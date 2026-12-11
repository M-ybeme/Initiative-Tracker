/**
 * Live Share signaling relay: the transport-agnostic room logic.
 *
 * The relay is deliberately generic (planning doc §20): it knows one host and some peers per
 * room, and forwards opaque `signal` payloads between them. It knows nothing about seats,
 * passwords, the Battle Map or any game state, and never inspects what it forwards.
 *
 * Both runtimes use this file unchanged:
 *   - relay/node-relay.mjs          local relay for development and Playwright tests (ws package)
 *   - relay/cloudflare/worker.mjs   the deployed relay (one Durable Object per room)
 *
 * A "connection" is any object with `send(text)` and `close(code, reason)`.
 *
 * Wire protocol (JSON text frames):
 *   relay -> host   {type:'registered'}
 *   relay -> peer   {type:'welcome', peerId}
 *   relay -> host   {type:'peer-joined', peerId} | {type:'peer-left', peerId}
 *   host  -> relay  {type:'signal', to: peerId, data}
 *   peer  -> relay  {type:'signal', data}                (always delivered to the host)
 *   relay -> any    {type:'signal', from: peerId | 'host', data}
 *   relay -> any    {type:'error', code, message}         (non-fatal)
 *   relay -> peer   {type:'host-left'}                    (then close 4410)
 * Fatal problems close the socket with one of the CLOSE codes below, so a client can tell a
 * relay/room problem (signaling) from a WebRTC/ICE problem.
 *
 * Host recovery (Milestone 7B). OPT-IN PER ROOM, fixed when the host first registers:
 *   /rooms/<id>?role=host             legacy room: when the host's socket closes, every peer gets
 *                                     host-left / 4410 at once and the room is gone (unchanged)
 *   /rooms/<id>?role=host&recover=1   recovery room:
 *     relay -> host   {type:'registered', version, resumeToken, graceMs}
 *     host  -> relay  {type:'end'}                        intentional end: no grace, peers host-left / 4410,
 *                                                         the room id is tombstoned (TOMBSTONE)
 *     host socket closes without `end`: the room is HOST-AWAY for graceMs; peers stay connected and get
 *     relay -> peer   {type:'host-away', graceMs}
 *     relay -> peer   {type:'welcome', peerId, version, hostAway}   (recovery rooms only)
 *     peer signals while the host is away are dropped (never queued)
 *   /rooms/<id>?role=host&resume=1    resume: the first frame must be
 *     host  -> relay  {type:'resume', token}               (never in the URL)
 *     relay -> host   {type:'resumed', version, resumeToken, graceMs}, then
 *     relay -> host   {type:'peer-joined', peerId}        once for every peer connected now
 *     refused with 4403 (no reason given); the grace deadline closes peers with 4408.
 * `end` is also accepted from a legacy host: it tears the room down exactly like a close.
 * The relay keeps only SHA-256 of the resume token (a 256-bit random value), never the token.
 */
import { sha256 } from './sha256.mjs';

export const RELAY_PROTOCOL_VERSION = 0;

// Room ids are 128-bit random values encoded as base64url (22 chars). The relay only checks the
// format; unguessability comes from the host generating them (js/modules/live-share/room-id.js
// keeps the same pattern, and a unit test checks the two agree).
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export const RELAY_LIMITS = Object.freeze({
  // An SDP offer with a data channel is ~1-3 KB; 16 KB leaves room without allowing bulk data.
  maxMessageBytes: 16 * 1024,
  // Milestone 5B.2: up to 8 player connections per room, a tabletop group with room to spare. The
  // host sends every player its own copy of the map and assets (a 16 MiB background is 128 MiB of
  // upload for 8), so this stays small. It counts connections, not admitted players: whether a
  // connection may see anything is the session host's admission decision, never the relay's.
  maxPeersPerRoom: 8,
  // Token bucket per connection: bursts of trickled ICE candidates are fine, floods are not. The
  // host's one socket carries the signaling of every player, so its bucket is this times
  // maxPeersPerRoom (8 players connecting at once must not get the host ejected).
  rateBurst: 60,
  rateRefillPerSecond: 20,
  // Milestone 8: peer joins per room, a token bucket for the room. Every accepted join costs the host a
  // TURN credential fetch, an RTCPeerConnection and an offer, so a client that connects and disconnects
  // in a loop must not be able to make the host do that without limit. 32 covers a full table joining
  // at once plus a round of reconnects (8 + 8 + 16 spare); after that, one join every 2 s. A refused
  // join closes with RATE_LIMITED, which players treat as transient (they retry on their schedule).
  joinBurst: 32,
  joinRefillPerSecond: 0.5,
});

// Milestone 7B: host recovery timing (recovery rooms only).
export const RELAY_RECOVERY = Object.freeze({
  // How long a recovery room waits for its host to resume after the host's socket closes without `end`.
  hostGraceMs: 60 * 1000,
  // A resume socket must send a valid `resume` frame within this, or it is refused.
  resumeHandshakeMs: 5 * 1000,
  // After an intentional end or an expired grace, the room id refuses hosts, peers and resumes this long.
  tombstoneMs: 15 * 60 * 1000,
  // Resume sockets waiting for their handshake at once, per room. Milestone 8: when full, the oldest
  // waiting socket is refused to make room for the new one (rather than refusing the newcomer), so
  // sockets that open and never send their token can't keep the real host from resuming: its
  // handshake completes within one round trip of opening.
  maxPendingResumes: 4,
});

export const CLOSE = Object.freeze({
  BAD_REQUEST: 4400,
  RESUME_REFUSED: 4403,
  NO_HOST: 4404,
  HOST_EXPIRED: 4408,
  HOST_EXISTS: 4409,
  HOST_LEFT: 4410,
  HOST_REPLACED: 4411,
  TOO_LARGE: 4413,
  RATE_LIMITED: 4429,
  ROOM_FULL: 4503,
});

// The Durable Object storage key of a room's durable record (relay/cloudflare/worker.mjs).
export const DURABLE_RECORD_KEY = 'room';

// A room's lifecycle. Legacy rooms only ever go IDLE -> LEGACY -> IDLE.
export const PHASE = Object.freeze({
  IDLE: 'idle', // no host has registered (or a legacy host left, or a tombstone expired)
  LEGACY: 'legacy-active',
  ACTIVE: 'recovery-active',
  AWAY: 'recovery-host-away',
  ENDED: 'ended', // tombstone
});

// 32 random bytes, base64url without padding.
export const RESUME_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const byteLength = (text) => new TextEncoder().encode(text).length;

export function randomPeerId() {
  const bytes = new Uint8Array(9);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomResumeToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The stored verifier of a resume token: hex SHA-256 of its text. */
export function resumeVerifier(token) {
  return Array.from(sha256(new TextEncoder().encode(token)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Compares two equal-length hex digests without stopping at the first difference.
function sameDigest(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Aggregate counters only: never tokens, digests or payloads. */
export function createRelayStats() {
  return {
    recoveryRoomsRegistered: 0,
    hostAwayTransitions: 0,
    resumesAccepted: 0,
    resumesRefused: 0,
    graceExpired: 0,
    explicitEnds: 0,
    signalsDroppedHostAway: 0,
    joinsRateLimited: 0, // Milestone 8: peer joins refused by the room's join budget
    resumesEvicted: 0, // Milestone 8: waiting resume sockets refused to make room for a newer one
  };
}

/**
 * Parse `/rooms/<roomId>?role=host|peer[&recover=1|&resume=1]` from a request URL. Returns null when
 * invalid. A legacy request returns exactly {roomId, role}; `mode` ('recover' | 'resume') is only
 * present on a host request that asks for it.
 */
export function parseRoomRequest(url) {
  const match = /^\/rooms\/([^/]+)\/?$/.exec(url.pathname);
  if (!match || !ROOM_ID_PATTERN.test(match[1])) return null;
  const role = url.searchParams.get('role');
  if (role !== 'host' && role !== 'peer') return null;
  const recover = url.searchParams.get('recover');
  const resume = url.searchParams.get('resume');
  if (recover === null && resume === null) return { roomId: match[1], role };
  if (role !== 'host' || (recover !== null && resume !== null)) return null;
  if (recover !== null) return recover === '1' ? { roomId: match[1], role, mode: 'recover' } : null;
  return resume === '1' ? { roomId: match[1], role, mode: 'resume' } : null;
}

export class RelayRoom {
  constructor({
    limits = RELAY_LIMITS,
    recovery = RELAY_RECOVERY,
    now = () => Date.now(),
    createPeerId = randomPeerId,
    createResumeToken = randomResumeToken,
    stats = createRelayStats(),
  } = {}) {
    this.limits = limits;
    this.recovery = recovery;
    this.now = now;
    this.createPeerId = createPeerId;
    this.createResumeToken = createResumeToken;
    this.stats = stats;
    this.phase = PHASE.IDLE;
    this.host = null;
    this.peers = new Map(); // peerId -> conn
    this.pending = new Map(); // resume conn -> handshake deadline
    this.info = new Map(); // conn -> { role: 'host' | 'peer' | 'pending', peerId, tokens, refilledAt }
    this.verifier = null; // SHA-256 of the current resume token (recovery rooms)
    this.graceUntil = null; // AWAY
    this.endedUntil = null; // ENDED
    this.joins = { tokens: limits.joinBurst, refilledAt: now() }; // the room's peer-join budget (Milestone 8)
  }

  get isRecovery() {
    return this.phase === PHASE.ACTIVE || this.phase === PHASE.AWAY;
  }

  /** Nothing to keep: no sockets, and no grace or tombstone. */
  get isEmpty() {
    return this.phase === PHASE.IDLE && !this.host && this.peers.size === 0 && this.pending.size === 0;
  }

  /** Register a new connection. Returns false (and closes it) when it is refused. */
  join(conn, role, mode) {
    this.runDue();
    if (role === 'host') {
      if (mode === 'resume') return this.beginResume(conn);
      if (mode !== undefined && mode !== 'recover') return refuse(conn, CLOSE.BAD_REQUEST, 'unknown mode');
      // One host per room id, and never a new host for a room that is waiting for its host or ended.
      if (this.phase !== PHASE.IDLE) return refuse(conn, CLOSE.HOST_EXISTS, 'room already has a host');
      this.host = conn;
      this.track(conn, 'host', null);
      if (mode === 'recover') {
        this.phase = PHASE.ACTIVE;
        this.stats.recoveryRoomsRegistered += 1;
        const resumeToken = this.issueToken();
        send(conn, { type: 'registered', version: RELAY_PROTOCOL_VERSION, resumeToken, graceMs: this.recovery.hostGraceMs });
      } else {
        this.phase = PHASE.LEGACY;
        send(conn, { type: 'registered', version: RELAY_PROTOCOL_VERSION });
      }
      return true;
    }
    if (role !== 'peer' || mode !== undefined) return refuse(conn, CLOSE.BAD_REQUEST, 'unknown role');
    if (this.phase === PHASE.ENDED) return refuse(conn, CLOSE.HOST_LEFT, 'host left');
    if (this.phase === PHASE.IDLE) return refuse(conn, CLOSE.NO_HOST, 'no host in this room');
    if (this.peers.size >= this.limits.maxPeersPerRoom) return refuse(conn, CLOSE.ROOM_FULL, 'room is full');
    if (!this.takeJoin()) {
      this.stats.joinsRateLimited += 1;
      return refuse(conn, CLOSE.RATE_LIMITED, 'too many joins');
    }

    let peerId = this.createPeerId();
    while (this.peers.has(peerId) || peerId === 'host') peerId = this.createPeerId();
    this.peers.set(peerId, conn);
    this.track(conn, 'peer', peerId);
    if (this.phase === PHASE.LEGACY) send(conn, { type: 'welcome', peerId, version: RELAY_PROTOCOL_VERSION });
    else send(conn, { type: 'welcome', peerId, version: RELAY_PROTOCOL_VERSION, hostAway: this.phase === PHASE.AWAY });
    if (this.host) send(this.host, { type: 'peer-joined', peerId });
    return true;
  }

  /** Handle one incoming frame. `raw` is a string for text frames. */
  receive(conn, raw) {
    this.runDue();
    const info = this.info.get(conn);
    if (!info) return;
    const pending = info.role === 'pending';

    if (typeof raw !== 'string') return pending ? this.refuseResume(conn) : this.eject(conn, CLOSE.BAD_REQUEST, 'text frames only');
    if (byteLength(raw) > this.limits.maxMessageBytes) return pending ? this.refuseResume(conn) : this.eject(conn, CLOSE.TOO_LARGE, 'message too large');
    if (!this.takeToken(info)) return pending ? this.refuseResume(conn) : this.eject(conn, CLOSE.RATE_LIMITED, 'too many messages');

    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return pending ? this.refuseResume(conn) : this.eject(conn, CLOSE.BAD_REQUEST, 'malformed JSON');
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return pending ? this.refuseResume(conn) : this.eject(conn, CLOSE.BAD_REQUEST, 'malformed message');
    // A resume socket is nobody until its first frame proves the token: it can't signal, end or receive.
    if (pending) return this.completeResume(conn, msg);
    if (msg.type === 'end' && info.role === 'host') return this.endByHost(conn);
    if (msg.type !== 'signal') return this.eject(conn, CLOSE.BAD_REQUEST, 'unknown message type');
    if (!msg.data || typeof msg.data !== 'object') return this.eject(conn, CLOSE.BAD_REQUEST, 'signal without data');

    if (info.role === 'host') {
      const target = typeof msg.to === 'string' ? this.peers.get(msg.to) : undefined;
      // Not fatal: the peer may have left while the host's message was in flight.
      if (!target) return send(conn, { type: 'error', code: 'unknown-peer', message: 'no such peer' });
      send(target, { type: 'signal', from: 'host', data: msg.data });
    } else if (this.host) {
      send(this.host, { type: 'signal', from: info.peerId, data: msg.data });
    } else {
      // Host away: dropped, never queued. The resumed host starts negotiation again with a fresh offer.
      this.stats.signalsDroppedHostAway += 1;
    }
  }

  /** A connection closed (for any reason). */
  leave(conn) {
    this.runDue();
    const info = this.info.get(conn);
    if (!info) return; // includes a host that ended, was replaced or was refused: its close changes nothing
    this.info.delete(conn);

    if (info.role === 'pending') {
      this.pending.delete(conn);
    } else if (info.role === 'host') {
      this.host = null;
      if (this.phase === PHASE.ACTIVE) {
        // A recovery host lost without `end`: keep the room and its peers for the grace period.
        this.phase = PHASE.AWAY;
        this.graceUntil = this.now() + this.recovery.hostGraceMs;
        this.stats.hostAwayTransitions += 1;
        for (const peer of this.peers.values()) send(peer, { type: 'host-away', graceMs: this.recovery.hostGraceMs });
      } else {
        // Legacy: exactly the pre-7B behavior.
        this.closePeers(CLOSE.HOST_LEFT);
        this.phase = PHASE.IDLE;
      }
    } else {
      this.peers.delete(info.peerId);
      if (this.host) send(this.host, { type: 'peer-left', peerId: info.peerId });
    }
  }

  /** The earliest time something is due (grace, tombstone or a resume handshake), or null. */
  nextDeadline() {
    let next = null;
    const consider = (t) => {
      if (typeof t === 'number' && (next === null || t < next)) next = t;
    };
    for (const deadline of this.pending.values()) consider(deadline);
    if (this.phase === PHASE.AWAY) consider(this.graceUntil);
    if (this.phase === PHASE.ENDED) consider(this.endedUntil);
    return next;
  }

  /** A timer or alarm fired. Safe at any time: it only does what is due now (a stale call does nothing). */
  onDeadline() {
    this.runDue();
  }

  runDue() {
    const now = this.now();
    for (const [conn, deadline] of [...this.pending]) if (now >= deadline) this.refuseResume(conn);
    if (this.phase === PHASE.AWAY && now >= this.graceUntil) {
      this.stats.graceExpired += 1;
      this.terminate(CLOSE.HOST_EXPIRED, this.graceUntil);
    }
    if (this.phase === PHASE.ENDED && now >= this.endedUntil) {
      this.phase = PHASE.IDLE;
      this.endedUntil = null;
    }
  }

  /**
   * What a runtime must keep across a restart (Cloudflare Durable Object storage). Null for legacy
   * and idle rooms. Never the raw token: only its verifier.
   */
  durableRecord() {
    if (this.phase === PHASE.ACTIVE) return { v: 1, phase: 'active', verifier: this.verifier };
    if (this.phase === PHASE.AWAY) return { v: 1, phase: 'away', verifier: this.verifier, graceUntil: this.graceUntil };
    if (this.phase === PHASE.ENDED) return { v: 1, phase: 'ended', endedUntil: this.endedUntil };
    return null;
  }

  /**
   * Restore a durable record into a fresh room (no sockets exist). An 'active' record means the
   * runtime lost the host's socket without a close: that is an unexpected host loss, so the grace
   * period starts now. Anything malformed is ignored.
   */
  restore(record) {
    if (!record || record.v !== 1 || this.phase !== PHASE.IDLE) return;
    const isVerifier = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
    if ((record.phase === 'active' || record.phase === 'away') && isVerifier(record.verifier)) {
      this.phase = PHASE.AWAY;
      this.verifier = record.verifier;
      this.graceUntil = record.phase === 'away' && Number.isFinite(record.graceUntil) ? record.graceUntil : this.now() + this.recovery.hostGraceMs;
    } else if (record.phase === 'ended' && Number.isFinite(record.endedUntil)) {
      this.phase = PHASE.ENDED;
      this.endedUntil = record.endedUntil;
    }
    this.runDue();
  }

  // ---- internals ----

  issueToken() {
    const token = this.createResumeToken();
    this.verifier = resumeVerifier(token);
    return token;
  }

  beginResume(conn) {
    if (!this.isRecovery) {
      this.stats.resumesRefused += 1;
      return refuse(conn, CLOSE.RESUME_REFUSED, 'resume refused');
    }
    // Full: the oldest waiting socket goes (Map order is arrival order), never the newcomer.
    while (this.pending.size >= Math.max(1, this.recovery.maxPendingResumes)) {
      this.stats.resumesEvicted += 1;
      this.refuseResume(this.pending.keys().next().value);
    }
    this.pending.set(conn, this.now() + this.recovery.resumeHandshakeMs);
    this.track(conn, 'pending', null);
    return true;
  }

  completeResume(conn, msg) {
    const keys = Object.keys(msg);
    const wellFormed = msg.type === 'resume' && keys.length === 2 && typeof msg.token === 'string' && RESUME_TOKEN_PATTERN.test(msg.token);
    if (!wellFormed || !this.isRecovery || !sameDigest(resumeVerifier(msg.token), this.verifier)) return this.refuseResume(conn);

    // The token is current: this socket becomes the host. The old token stops working at once, so a
    // second attempt with it (concurrent or later) is refused.
    this.pending.delete(conn);
    const old = this.host;
    if (old) {
      // Half-open old host: retire it first, so its later close callback finds nothing to do.
      this.info.delete(old);
      close(old, CLOSE.HOST_REPLACED, 'host replaced');
    }
    this.host = conn;
    this.track(conn, 'host', null);
    this.phase = PHASE.ACTIVE;
    this.graceUntil = null;
    this.stats.resumesAccepted += 1;
    const resumeToken = this.issueToken();
    send(conn, { type: 'resumed', version: RELAY_PROTOCOL_VERSION, resumeToken, graceMs: this.recovery.hostGraceMs });
    // Membership now, not when the host left: peers that left meanwhile are gone, new ones are here.
    for (const peerId of this.peers.keys()) send(conn, { type: 'peer-joined', peerId });
  }

  refuseResume(conn) {
    this.pending.delete(conn);
    this.info.delete(conn);
    this.stats.resumesRefused += 1;
    close(conn, CLOSE.RESUME_REFUSED, 'resume refused');
  }

  endByHost(conn) {
    this.stats.explicitEnds += 1;
    this.info.delete(conn);
    this.host = null;
    if (this.phase === PHASE.LEGACY) {
      this.closePeers(CLOSE.HOST_LEFT);
      this.phase = PHASE.IDLE;
    } else {
      this.terminate(CLOSE.HOST_LEFT, this.now());
    }
    close(conn, 1000, 'ended');
  }

  // Recovery rooms: end for good. Peers are closed, the token is forgotten, and the id is tombstoned.
  terminate(code, at) {
    this.closePeers(code);
    for (const conn of [...this.pending.keys()]) this.refuseResume(conn);
    this.verifier = null;
    this.graceUntil = null;
    this.phase = PHASE.ENDED;
    this.endedUntil = at + this.recovery.tombstoneMs;
  }

  closePeers(code) {
    for (const peer of this.peers.values()) {
      this.info.delete(peer);
      if (code === CLOSE.HOST_LEFT) {
        send(peer, { type: 'host-left' });
        close(peer, code, 'host left');
      } else {
        close(peer, code, 'host did not return');
      }
    }
    this.peers.clear();
  }

  track(conn, role, peerId) {
    const scale = role === 'host' ? Math.max(1, this.limits.maxPeersPerRoom) : 1;
    this.info.set(conn, { role, peerId, scale, tokens: this.limits.rateBurst * scale, refilledAt: this.now() });
  }

  takeToken(info) {
    const now = this.now();
    const refill = ((now - info.refilledAt) / 1000) * this.limits.rateRefillPerSecond * info.scale;
    info.tokens = Math.min(this.limits.rateBurst * info.scale, info.tokens + refill);
    info.refilledAt = now;
    if (info.tokens < 1) return false;
    info.tokens -= 1;
    return true;
  }

  // The room's peer-join token bucket (Milestone 8): refills continuously, at most joinBurst.
  takeJoin() {
    const now = this.now();
    const j = this.joins;
    const elapsed = Math.max(0, now - j.refilledAt); // a clock that went backwards refills nothing
    j.tokens = Math.min(this.limits.joinBurst, j.tokens + (elapsed / 1000) * this.limits.joinRefillPerSecond);
    j.refilledAt = now;
    if (j.tokens < 1) return false;
    j.tokens -= 1;
    return true;
  }

  eject(conn, code, reason) {
    close(conn, code, reason);
    this.leave(conn);
  }
}

function send(conn, msg) {
  try {
    conn.send(JSON.stringify(msg));
  } catch {
    // The socket is already closing; its close handler will clean up.
  }
}

function close(conn, code, reason) {
  try {
    conn.close(code, reason);
  } catch {}
}

function refuse(conn, code, reason) {
  close(conn, code, reason);
  return false;
}
