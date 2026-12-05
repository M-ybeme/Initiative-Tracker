/**
 * Live Share message validation.
 *
 * Everything that arrives from the relay or over a data channel came from another browser and
 * is untrusted (planning doc §22): it is size-checked, parsed and validated against a known
 * shape before use, and unknown types are rejected. Text is only ever rendered with textContent.
 *
 * Data-channel protocol v0 (PROTOCOL_VERSION 0) is no longer the Live Share player protocol. Since
 * Milestone 5B.2 every message between the session host and its players, game and admission alike, is
 * protocol v1 (protocol-v1.js); the session host refuses v0, and the player page accepts only the v0
 * `hello` below. What remains here:
 *   hello               Milestone 0 test message, still sent by the networking harness's host
 *                       (liveshare-dev.html without #room) and shown by the player page. The only live
 *                       v0 path.
 *   battlemap-snapshot, asset-meta, asset-abort, asset-request
 *                       the Milestone 2-4 v0 Battle Map messages. encodeBattleMapSnapshot and their
 *                       parseChannelMessage branches (and its binary-chunk branch; v1 reads the same
 *                       chunk frames from asset-protocol.js) are kept only because older tests use them;
 *                       nothing in production sends or accepts them. Do not restore them to the player
 *                       path. They go, with `hello`, once the networking harness moves to the session host.
 * The relay frame and WebRTC signal parsers and MAX_CHANNEL_MESSAGE_BYTES below are not v0-specific and
 * stay in use.
 */
import { validateBattleMapSnapshot } from './battlemap-snapshot.js';
import { parseAssetChunk, validateAssetRequest, validateAssetMeta, validateAssetAbort } from './asset-protocol.js';

export const PROTOCOL_VERSION = 0;
// Largest data-channel message either side accepts. A Battle Map snapshot is usually a few KB (a
// token is ~150 bytes), but the projection allows up to 500 tokens and 500 measurements, so the
// limit sits just under the 256 KiB SCTP message size Chrome, Firefox and Safari all accept. The
// host refuses to send anything larger (protocol-v1.js encode) and the player rejects it unread.
export const MAX_CHANNEL_MESSAGE_BYTES = 240 * 1024;
export const MAX_HELLO_TEXT_LENGTH = 200;
const MAX_SDP_LENGTH = 12 * 1024;
const MAX_CANDIDATE_LENGTH = 1024;

const byteLength = (text) => new TextEncoder().encode(text).length;
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function parseJson(raw, maxBytes) {
  if (typeof raw !== 'string') return { ok: false, error: 'not a text message' };
  if (byteLength(raw) > maxBytes) return { ok: false, error: 'message too large' };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, error: 'malformed JSON' };
  }
}

// ---- Relay frames (relay -> client) ---------------------------------------------------------

const RELAY_FRAME_TYPES = new Set(['registered', 'resumed', 'welcome', 'peer-joined', 'peer-left', 'signal', 'host-away', 'host-left', 'error']);

// Milestone 7B host recovery (opt-in rooms only): the relay's opaque resume capability (32 random
// bytes, base64url) and its authoritative grace period.
export const RESUME_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAX_GRACE_MS = 60 * 60 * 1000;
const isGraceMs = (v) => Number.isInteger(v) && v > 0 && v <= MAX_GRACE_MS;
const isResumeToken = (v) => typeof v === 'string' && RESUME_TOKEN_PATTERN.test(v);

export function parseRelayFrame(raw) {
  const parsed = parseJson(raw, 64 * 1024);
  if (!parsed.ok) return parsed;
  const msg = parsed.value;
  if (!isPlainObject(msg) || !RELAY_FRAME_TYPES.has(msg.type)) return { ok: false, error: 'unknown relay frame' };
  if ((msg.type === 'welcome' || msg.type === 'peer-joined' || msg.type === 'peer-left') && !isPeerId(msg.peerId)) {
    return { ok: false, error: 'relay frame without a valid peerId' };
  }
  if (msg.type === 'signal' && (typeof msg.from !== 'string' || !isPlainObject(msg.data))) {
    return { ok: false, error: 'malformed signal frame' };
  }
  // A legacy `registered` has neither recovery field; a recovery one has both.
  if (msg.type === 'registered' && (msg.resumeToken !== undefined || msg.graceMs !== undefined) && !(isResumeToken(msg.resumeToken) && isGraceMs(msg.graceMs))) {
    return { ok: false, error: 'malformed registered frame' };
  }
  if (msg.type === 'resumed' && !(isResumeToken(msg.resumeToken) && isGraceMs(msg.graceMs))) return { ok: false, error: 'malformed resumed frame' };
  if (msg.type === 'host-away' && !isGraceMs(msg.graceMs)) return { ok: false, error: 'malformed host-away frame' };
  if (msg.type === 'welcome' && msg.hostAway !== undefined && typeof msg.hostAway !== 'boolean') return { ok: false, error: 'malformed welcome frame' };
  return { ok: true, message: msg };
}

function isPeerId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

// ---- WebRTC negotiation payloads (the opaque `data` of a relay signal) ---------------------

export function describeSignal(description) {
  return { kind: 'description', description: { type: description.type, sdp: description.sdp } };
}

export function candidateSignal(candidate) {
  // `candidate: null` would mean end-of-candidates; callers simply don't send it.
  return {
    kind: 'candidate',
    candidate: {
      candidate: candidate.candidate,
      sdpMid: candidate.sdpMid ?? null,
      sdpMLineIndex: candidate.sdpMLineIndex ?? null,
    },
  };
}

export function parseSignalData(data) {
  if (!isPlainObject(data)) return { ok: false, error: 'signal is not an object' };
  if (data.kind === 'description') {
    const d = data.description;
    if (!isPlainObject(d) || (d.type !== 'offer' && d.type !== 'answer')) return { ok: false, error: 'bad description type' };
    if (typeof d.sdp !== 'string' || d.sdp.length > MAX_SDP_LENGTH) return { ok: false, error: 'bad sdp' };
    return { ok: true, signal: { kind: 'description', description: { type: d.type, sdp: d.sdp } } };
  }
  if (data.kind === 'candidate') {
    const c = data.candidate;
    if (!isPlainObject(c) || typeof c.candidate !== 'string' || c.candidate.length > MAX_CANDIDATE_LENGTH) {
      return { ok: false, error: 'bad candidate' };
    }
    const sdpMid = typeof c.sdpMid === 'string' && c.sdpMid.length <= 64 ? c.sdpMid : null;
    const sdpMLineIndex = Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 64 ? c.sdpMLineIndex : null;
    if (sdpMid === null && sdpMLineIndex === null) return { ok: false, error: 'candidate without sdpMid or sdpMLineIndex' };
    return { ok: true, signal: { kind: 'candidate', candidate: { candidate: c.candidate, sdpMid, sdpMLineIndex } } };
  }
  return { ok: false, error: 'unknown signal kind' };
}

// ---- Data-channel messages (host <-> player) ------------------------------------------------

export function encodeHello(text = 'hello') {
  return JSON.stringify({ v: PROTOCOL_VERSION, type: 'hello', text: String(text).slice(0, MAX_HELLO_TEXT_LENGTH) });
}

/**
 * The `battlemap-snapshot` message for a snapshot from the Battle Map seam, sent as is. Returns
 * `{ ok: true, text }`, or `{ ok: false, error }` when it would be too large to send.
 */
export function encodeBattleMapSnapshot(snapshot) {
  const text = JSON.stringify({ v: PROTOCOL_VERSION, type: 'battlemap-snapshot', payload: snapshot });
  if (byteLength(text) > MAX_CHANNEL_MESSAGE_BYTES) return { ok: false, error: 'snapshot too large to send' };
  return { ok: true, text };
}

/**
 * Parse and validate one data-channel message. Returns `{ ok: true, message }` or
 * `{ ok: false, error, type? }`; `type` is set when a message of a known type failed validation.
 */
export function parseChannelMessage(raw) {
  // Binary messages are asset chunks (Milestone 3); everything else is JSON text.
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) return parseAssetChunk(raw);
  const parsed = parseJson(raw, MAX_CHANNEL_MESSAGE_BYTES);
  if (!parsed.ok) return parsed;
  const msg = parsed.value;
  if (!isPlainObject(msg)) return { ok: false, error: 'message is not an object' };
  if (msg.v !== PROTOCOL_VERSION) return { ok: false, error: `unsupported protocol version ${JSON.stringify(msg.v)}` };
  if (msg.type === 'hello') {
    if (typeof msg.text !== 'string' || msg.text.length > MAX_HELLO_TEXT_LENGTH) return { ok: false, error: 'bad hello text' };
    return { ok: true, message: { type: 'hello', text: msg.text } };
  }
  if (msg.type === 'battlemap-snapshot') {
    const checked = validateBattleMapSnapshot(msg.payload);
    if (!checked.ok) return { ok: false, type: 'battlemap-snapshot', error: `bad battlemap-snapshot: ${checked.error}` };
    return { ok: true, message: { type: 'battlemap-snapshot', snapshot: checked.snapshot } };
  }
  const assetValidators = { 'asset-request': validateAssetRequest, 'asset-meta': validateAssetMeta, 'asset-abort': validateAssetAbort };
  if (Object.prototype.hasOwnProperty.call(assetValidators, msg.type)) {
    const checked = assetValidators[msg.type](msg);
    return checked.ok ? checked : { ok: false, type: msg.type, error: checked.error };
  }
  return { ok: false, error: 'unknown message type' };
}
