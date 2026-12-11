// @vitest-environment node
//
// Milestone 8: exact boundaries (limit - 1, limit, limit + 1) of the remotely influenced limits that
// had no boundary test before M8, in one place. Limits added in M8 have their boundary tests next to
// their code's other tests (relay join budget, TURN request limit, remote ICE candidates).
import { describe, it, expect } from 'vitest';
import { RelayRoom, CLOSE, RELAY_LIMITS } from '../../relay/room-core.mjs';
import { parseSignalData, parseChannelMessage, MAX_CHANNEL_MESSAGE_BYTES } from '../../js/modules/live-share/protocol.js';
import { parsePlayerMessage } from '../../js/modules/live-share/protocol-v1.js';
import { ASSET_LIMITS, MAX_REQUEST_IDS, CHUNK_BYTES, chunkCountFor, validateAssetMeta } from '../../js/modules/live-share/asset-protocol.js';
import { createAssetSender, MAX_QUEUED_REQUESTS, ASSET_BUFFER_BUDGET_BYTES } from '../../js/modules/live-share/asset-sender.js';
import { MAX_ACTIVE_TRANSFERS, MAX_IN_FLIGHT_BYTES } from '../../js/modules/live-share/asset-cache.js';
import { createSessionPlayers, INBOUND_LIMIT } from '../../js/modules/live-share/session-players.js';

const id = (n) => n.toString(16).padStart(64, '0');

function fakeConn() {
  return {
    sent: [],
    closed: null,
    send(text) {
      this.sent.push(JSON.parse(text));
    },
    close(code, reason) {
      this.closed = { code, reason };
    },
  };
}

describe('relay: maximum text frame (16 KiB, counted in UTF-8 bytes)', () => {
  const frameOf = (bytes, ch = 'x') => {
    const base = JSON.stringify({ type: 'signal', data: { kind: 'candidate', pad: '' } });
    const padBytes = bytes - base.length;
    const unit = new TextEncoder().encode(ch).length;
    return JSON.stringify({ type: 'signal', data: { kind: 'candidate', pad: ch.repeat(Math.floor(padBytes / unit)) + 'x'.repeat(padBytes % unit) } });
  };
  it.each([
    ['limit - 1', RELAY_LIMITS.maxMessageBytes - 1, null],
    ['limit', RELAY_LIMITS.maxMessageBytes, null],
    ['limit + 1', RELAY_LIMITS.maxMessageBytes + 1, CLOSE.TOO_LARGE],
  ])('%s bytes', (_l, bytes, closed) => {
    for (const ch of ['x', 'é', '€']) {
      const room = new RelayRoom();
      const host = fakeConn();
      const peer = fakeConn();
      room.join(host, 'host');
      room.join(peer, 'peer');
      const frame = frameOf(bytes, ch);
      expect(new TextEncoder().encode(frame).length).toBe(bytes);
      room.receive(peer, frame);
      expect(peer.closed && peer.closed.code).toBe(closed);
      expect(host.closed).toBeNull(); // an abusive peer never takes the host down
    }
  });
});

describe('signal payload: SDP 12 KiB and candidate 1 KiB (parseSignalData, before WebRTC sees them)', () => {
  const sdp = (n) => ({ kind: 'description', description: { type: 'offer', sdp: 'v'.repeat(n) } });
  const cand = (n) => ({ kind: 'candidate', candidate: { candidate: 'c'.repeat(n), sdpMid: '0' } });
  it.each([
    [12 * 1024 - 1, true],
    [12 * 1024, true],
    [12 * 1024 + 1, false],
  ])('SDP of %i characters: accepted %s', (n, ok) => expect(parseSignalData(sdp(n)).ok).toBe(ok));
  it.each([
    [1023, true],
    [1024, true],
    [1025, false],
  ])('candidate of %i characters: accepted %s', (n, ok) => expect(parseSignalData(cand(n)).ok).toBe(ok));
  it('extreme sdpMLineIndex / sdpMid values are refused or dropped, never passed through', () => {
    for (const sdpMLineIndex of [-1, 64, 1e300, 2 ** 53, 1.5, NaN, '0']) {
      const parsed = parseSignalData({ kind: 'candidate', candidate: { candidate: 'c', sdpMLineIndex } });
      expect(parsed.ok).toBe(false);
    }
    expect(parseSignalData({ kind: 'candidate', candidate: { candidate: 'c', sdpMid: 'm'.repeat(65), sdpMLineIndex: 0 } }).signal.candidate.sdpMid).toBeNull();
  });
});

describe('data channel: structured message ceiling (240 KiB, both directions)', () => {
  const padded = (bytes) => {
    const base = JSON.stringify({ v: 1, type: 'leave', pad: '' });
    return JSON.stringify({ v: 1, type: 'leave', pad: 'x'.repeat(bytes - base.length) });
  };
  it.each([
    ['limit - 1', MAX_CHANNEL_MESSAGE_BYTES - 1, false],
    ['limit', MAX_CHANNEL_MESSAGE_BYTES, false],
    ['limit + 1', MAX_CHANNEL_MESSAGE_BYTES + 1, true],
  ])('%s: "too large" only above the limit, checked before JSON.parse', (_l, bytes, tooLarge) => {
    const text = padded(bytes);
    expect(text.length).toBe(bytes);
    const player = parsePlayerMessage(text);
    expect(player.ok).toBe(false); // an extra field is refused anyway: strict field lists
    expect(player.error === 'message too large').toBe(tooLarge);
    const host = parseChannelMessage(text);
    expect(host.error === 'message too large').toBe(tooLarge);
  });
});

describe('assets: request ids, metadata limits, and the host queue', () => {
  it.each([
    [MAX_REQUEST_IDS - 1, true],
    [MAX_REQUEST_IDS, true],
    [MAX_REQUEST_IDS + 1, false],
  ])('an asset-request with %i ids: accepted %s', (n, ok) => {
    const msg = JSON.stringify({ v: 1, type: 'asset-request', assetIds: Array.from({ length: n }, (_, i) => id(i + 1)) });
    expect(parsePlayerMessage(msg).ok).toBe(ok);
  });

  it.each([
    ['background', ASSET_LIMITS.background.maxBytes],
    ['token', ASSET_LIMITS.token.maxBytes],
  ])('%s byte length: limit - 1 and limit accepted, limit + 1 refused', (kind, max) => {
    const meta = (byteLength) => ({ asset: { assetId: id(1), kind, mime: 'image/webp', byteLength, width: 10, height: 10, chunkCount: chunkCountFor(byteLength) } });
    expect(validateAssetMeta(meta(max - 1)).ok).toBe(true);
    expect(validateAssetMeta(meta(max)).ok).toBe(true);
    expect(validateAssetMeta(meta(max + 1)).ok).toBe(false);
  });

  it.each([
    ['background', ASSET_LIMITS.background],
    ['token', ASSET_LIMITS.token],
  ])('%s dimensions and pixel count at the boundary', (kind, l) => {
    const meta = (width, height) => ({ asset: { assetId: id(1), kind, mime: 'image/png', byteLength: 100, width, height, chunkCount: 1 } });
    expect(validateAssetMeta(meta(l.maxDimension, Math.floor(l.maxPixels / l.maxDimension))).ok).toBe(true);
    expect(validateAssetMeta(meta(l.maxDimension + 1, 1)).ok).toBe(false);
    const side = Math.floor(Math.sqrt(l.maxPixels));
    expect(validateAssetMeta(meta(side, side)).ok).toBe(true);
    expect(validateAssetMeta(meta(side + 1, side + 1)).ok).toBe(false); // one pixel over in each direction
  });

  it('player in-flight bytes: MAX_IN_FLIGHT_BYTES holds two maximum backgrounds, more than MAX_ACTIVE_TRANSFERS can ever reach with one background per snapshot', () => {
    expect(MAX_IN_FLIGHT_BYTES).toBe(2 * ASSET_LIMITS.background.maxBytes);
    const reachable = ASSET_LIMITS.background.maxBytes + (MAX_ACTIVE_TRANSFERS - 1) * ASSET_LIMITS.token.maxBytes;
    expect(reachable).toBeLessThanOrEqual(MAX_IN_FLIGHT_BYTES);
  });

  it(`host request queue: ${MAX_QUEUED_REQUESTS} waiting per player, the next answered 'limit', other players unaffected`, () => {
    const store = new Map();
    for (let i = 1; i <= MAX_QUEUED_REQUESTS + 3; i++) store.set(id(i), { assetId: id(i), kind: 'token', mime: 'image/webp', width: 1, height: 1, bytes: new Uint8Array(CHUNK_BYTES * 2) });
    const sender = createAssetSender({ protocolVersion: 1, getAsset: (k) => store.get(k) || null, hasAsset: (k) => store.has(k), setTimer: () => 1, clearTimer: () => {} });
    const stuck = (sent) => ({ send: (d) => sent.push(d) > 0, bufferedAmount: () => ASSET_BUFFER_BUDGET_BYTES, on() {}, off() {} });
    const a = [];
    const b = [];
    sender.addPeer('a', stuck(a));
    sender.addPeer('b', stuck(b));
    // The first id becomes the active transfer (its metadata goes out, then the channel is full).
    sender.request('a', [id(1)]);
    sender.request('a', Array.from({ length: MAX_QUEUED_REQUESTS - 1 }, (_, i) => id(i + 2))); // limit - 1 queued
    expect(sender.diagnostics()).toMatchObject({ queued: MAX_QUEUED_REQUESTS - 1, queueFull: 0 });
    sender.request('a', [id(MAX_QUEUED_REQUESTS + 1)]); // limit
    expect(sender.diagnostics()).toMatchObject({ queued: MAX_QUEUED_REQUESTS, queueFull: 0 });
    sender.request('a', [id(MAX_QUEUED_REQUESTS + 2)]); // limit + 1
    expect(sender.diagnostics()).toMatchObject({ queued: MAX_QUEUED_REQUESTS, queueFull: 1 });
    expect(JSON.parse(a.at(-1))).toMatchObject({ type: 'asset-abort', assetId: id(MAX_QUEUED_REQUESTS + 2), reason: 'limit' });
    sender.request('b', [id(1)]); // another player is served as usual
    expect(JSON.parse(b[0])).toMatchObject({ type: 'asset-meta' });
  });
});

describe('session host: inbound messages per peer (100 per 10 s), counted before parsing', () => {
  it('limit - 1 and limit are read, limit + 1 is dropped unread; the window ends; other peers unaffected', () => {
    const clock = { t: 1000 };
    const players = createSessionPlayers({ getSnapshot: () => null, getAsset: () => null, hasAsset: () => false, setTimer: () => 0, clearTimer: () => {}, now: () => clock.t });
    const link = () => {
      const fns = new Set();
      return { send: () => true, bufferedAmount: () => 0, on: (t, fn) => t === 'message' && fns.add(fn), off: () => {}, close() {}, say: (d) => fns.forEach((fn) => fn({ data: d })) };
    };
    const bad = link();
    const good = link();
    players.attach('bad', bad);
    players.attach('good', good);
    for (let i = 0; i < INBOUND_LIMIT.limit - 1; i++) bad.say('{not json');
    expect(players.diagnostics()).toMatchObject({ protocolErrors: INBOUND_LIMIT.limit - 1, messagesDropped: 0 });
    bad.say('{not json'); // limit
    expect(players.diagnostics()).toMatchObject({ protocolErrors: INBOUND_LIMIT.limit, messagesDropped: 0 });
    bad.say('{not json'); // limit + 1: dropped before parsing
    expect(players.diagnostics()).toMatchObject({ protocolErrors: INBOUND_LIMIT.limit, messagesDropped: 1 });
    good.say('{not json');
    expect(players.diagnostics()).toMatchObject({ protocolErrors: INBOUND_LIMIT.limit + 1, messagesDropped: 1 });
    clock.t += INBOUND_LIMIT.windowMs;
    bad.say('{not json');
    expect(players.diagnostics()).toMatchObject({ protocolErrors: INBOUND_LIMIT.limit + 2, messagesDropped: 1 });
    expect(players.peerState('bad')).toBe('unadmitted'); // throttled, not disconnected: no amplification
  });
});
