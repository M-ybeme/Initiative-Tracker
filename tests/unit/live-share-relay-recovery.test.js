// @vitest-environment node
//
// Milestone 7B: relay host recovery in the shared room logic (relay/room-core.mjs). Recovery is
// opt-in per room; legacy rooms must behave exactly as before 7B. Time is a fake clock throughout.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  RelayRoom,
  CLOSE,
  PHASE,
  RELAY_RECOVERY,
  RESUME_TOKEN_PATTERN,
  createRelayStats,
  parseRoomRequest,
  randomResumeToken,
  resumeVerifier,
} from '../../relay/room-core.mjs';
import { sha256 } from '../../relay/sha256.mjs';

const GRACE = RELAY_RECOVERY.hostGraceMs;
const HANDSHAKE = RELAY_RECOVERY.resumeHandshakeMs;
const TOMBSTONE = RELAY_RECOVERY.tombstoneMs;

function fakeConn(name = 'conn') {
  return {
    name,
    sent: [],
    closed: null,
    send(text) {
      if (this.closed) throw new Error('send after close');
      this.sent.push(JSON.parse(text));
    },
    close(code, reason) {
      if (!this.closed) this.closed = { code, reason };
    },
    types() {
      return this.sent.map((m) => m.type);
    },
    last() {
      return this.sent[this.sent.length - 1];
    },
  };
}

function setup(options = {}) {
  const clock = { t: 1_000_000 };
  let p = 0;
  let k = 0;
  const tokens = [];
  const stats = createRelayStats();
  const room = new RelayRoom({
    now: () => clock.t,
    createPeerId: () => `peer${++p}`,
    // Real-format tokens, recorded so the tests can present them.
    createResumeToken: () => {
      const token = `${String(++k).padStart(2, '0')}${'x'.repeat(41)}`;
      tokens.push(token);
      return token;
    },
    stats,
    ...options,
  });
  return { room, clock, tokens, stats };
}

const resumeFrame = (token) => JSON.stringify({ type: 'resume', token });
const signal = (data = { kind: 'candidate', n: 1 }) => JSON.stringify({ type: 'signal', data });
const hostSignal = (to, data = { kind: 'description', n: 1 }) => JSON.stringify({ type: 'signal', to, data });

function recoveryRoom(peerCount = 0) {
  const ctx = setup();
  const host = fakeConn('host');
  ctx.room.join(host, 'host', 'recover');
  const peers = [];
  for (let i = 0; i < peerCount; i++) {
    const peer = fakeConn(`peer${i + 1}`);
    ctx.room.join(peer, 'peer');
    peers.push(peer);
  }
  return { ...ctx, host, peers };
}

function resume(room, token) {
  const conn = fakeConn('resumer');
  const accepted = room.join(conn, 'host', 'resume');
  if (accepted) room.receive(conn, resumeFrame(token));
  return conn;
}

describe('SHA-256 and the resume token', () => {
  it('sha256 matches node:crypto (empty, short, block boundaries, long)', () => {
    for (const length of [0, 1, 3, 43, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const bytes = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff);
      expect(Buffer.from(sha256(bytes)).toString('hex')).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('a token is 256 random bits as 43 base64url characters; the verifier is SHA-256 of its text', () => {
    const a = randomResumeToken();
    const b = randomResumeToken();
    expect(a).toMatch(RESUME_TOKEN_PATTERN);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(a).not.toBe(b);
    expect(resumeVerifier(a)).toBe(createHash('sha256').update(a).digest('hex'));
  });
});

describe('request parsing: recovery is an explicit host capability', () => {
  const id = 'AbCdEfGhIjKlMnOpQrStUv';
  const parse = (q) => parseRoomRequest(new URL(`https://r.test/rooms/${id}?${q}`));

  it('legacy requests parse exactly as before; recover=1 and resume=1 add a mode', () => {
    expect(parse('role=host')).toEqual({ roomId: id, role: 'host' });
    expect(Object.keys(parse('role=host'))).toEqual(['roomId', 'role']);
    expect(parse('role=host&recover=1')).toEqual({ roomId: id, role: 'host', mode: 'recover' });
    expect(parse('role=host&resume=1')).toEqual({ roomId: id, role: 'host', mode: 'resume' });
  });

  it.each(['role=peer&recover=1', 'role=peer&resume=1', 'role=host&recover=1&resume=1', 'role=host&recover=2', 'role=host&resume=true', 'role=host&recover='])(
    'rejects %s',
    (q) => expect(parse(q)).toBeNull()
  );
});

describe('A. legacy rooms are unchanged', () => {
  it('a legacy host gets the pre-7B registered frame (no token), its peers the pre-7B welcome', () => {
    const { room } = setup();
    const host = fakeConn();
    const peer = fakeConn();
    room.join(host, 'host');
    room.join(peer, 'peer');
    expect(host.sent[0]).toEqual({ type: 'registered', version: 0 });
    expect(peer.sent).toEqual([{ type: 'welcome', peerId: 'peer1', version: 0 }]);
    expect(room.phase).toBe(PHASE.LEGACY);
    expect(room.durableRecord()).toBeNull();
  });

  it('a legacy host close: host-left + 4410 to every peer at once, no grace, the room is empty and reusable', () => {
    const { room, stats } = setup();
    const host = fakeConn();
    const peers = [fakeConn(), fakeConn()];
    room.join(host, 'host');
    peers.forEach((p) => room.join(p, 'peer'));
    room.leave(host);
    for (const p of peers) {
      expect(p.types()).toEqual(['welcome', 'host-left']);
      expect(p.closed.code).toBe(CLOSE.HOST_LEFT);
    }
    expect(room.phase).toBe(PHASE.IDLE);
    expect(room.isEmpty).toBe(true);
    expect(room.nextDeadline()).toBeNull();
    expect(stats.hostAwayTransitions).toBe(0);
    expect(room.join(fakeConn(), 'host')).toBe(true); // as before 7B: the id is just free again
  });

  it('a legacy host with zero peers leaves an empty room at once (not kept for grace)', () => {
    const { room } = setup();
    const host = fakeConn();
    room.join(host, 'host');
    room.leave(host);
    expect(room.isEmpty).toBe(true);
    expect(room.nextDeadline()).toBeNull();
  });

  it('an explicit end from a legacy host tears down exactly like a close (no tombstone)', () => {
    const { room, stats } = setup();
    const host = fakeConn();
    const peer = fakeConn();
    room.join(host, 'host');
    room.join(peer, 'peer');
    room.receive(host, JSON.stringify({ type: 'end' }));
    expect(peer.types()).toEqual(['welcome', 'host-left']);
    expect(peer.closed.code).toBe(CLOSE.HOST_LEFT);
    expect(host.closed.code).toBe(1000);
    room.leave(host); // its close callback
    expect(room.isEmpty).toBe(true);
    expect(stats.explicitEnds).toBe(1);
    expect(room.join(fakeConn(), 'host')).toBe(true);
  });

  it('a legacy room refuses resume (4403) and never becomes a recovery room', () => {
    const { room } = setup();
    const host = fakeConn();
    room.join(host, 'host');
    const r = fakeConn();
    expect(room.join(r, 'host', 'resume')).toBe(false);
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(room.join(fakeConn(), 'host', 'recover')).toBe(false); // second host: 4409 as before
    expect(room.phase).toBe(PHASE.LEGACY);
  });

  it('a peer can not ask for a mode', () => {
    const { room } = recoveryRoom();
    const p = fakeConn();
    expect(room.join(p, 'peer', 'recover')).toBe(false);
    expect(p.closed.code).toBe(CLOSE.BAD_REQUEST);
  });
});

describe('B–F. recovery rooms: registration, host away, peers and signals', () => {
  it('B. recovery registration issues a 256-bit token and the grace period; only the verifier is kept', () => {
    const { room, host, tokens, stats } = recoveryRoom();
    expect(host.sent).toEqual([{ type: 'registered', version: 0, resumeToken: tokens[0], graceMs: GRACE }]);
    expect(room.phase).toBe(PHASE.ACTIVE);
    expect(room.verifier).toBe(resumeVerifier(tokens[0]));
    expect(JSON.stringify(room.durableRecord())).not.toContain(tokens[0]);
    expect(stats.recoveryRoomsRegistered).toBe(1);
  });

  it('welcome says hostAway: false while the recovery host is here', () => {
    const { peers } = recoveryRoom(1);
    expect(peers[0].sent[0]).toEqual({ type: 'welcome', peerId: 'peer1', version: 0, hostAway: false });
  });

  it('C/D. a recovery host lost without end: HOST-AWAY, peers stay connected and get host-away (no host-left)', () => {
    const { room, host, peers, clock, stats } = recoveryRoom(2);
    room.leave(host);
    expect(room.phase).toBe(PHASE.AWAY);
    expect(room.graceUntil).toBe(clock.t + GRACE);
    for (const p of peers) {
      expect(p.last()).toEqual({ type: 'host-away', graceMs: GRACE });
      expect(p.closed).toBeNull();
      expect(p.types()).not.toContain('host-left');
    }
    expect(room.nextDeadline()).toBe(clock.t + GRACE);
    expect(stats.hostAwayTransitions).toBe(1);
    expect(room.isEmpty).toBe(false);
  });

  it('a host can not register over a room in grace (hijack): 4409; nor a recover host', () => {
    const { room, host } = recoveryRoom(1);
    room.leave(host);
    for (const mode of [undefined, 'recover']) {
      const attacker = fakeConn();
      expect(room.join(attacker, 'host', mode)).toBe(false);
      expect(attacker.closed.code).toBe(CLOSE.HOST_EXISTS);
    }
    expect(room.phase).toBe(PHASE.AWAY);
  });

  it('E. a new peer may join during grace: welcome hostAway: true; the peer cap still holds', () => {
    const { room, host } = recoveryRoom(7);
    room.leave(host);
    const p8 = fakeConn();
    expect(room.join(p8, 'peer')).toBe(true);
    expect(p8.sent).toEqual([{ type: 'welcome', peerId: 'peer8', version: 0, hostAway: true }]);
    const p9 = fakeConn();
    expect(room.join(p9, 'peer')).toBe(false);
    expect(p9.closed.code).toBe(CLOSE.ROOM_FULL);
  });

  it('F. a peer signal while the host is away is dropped: no error, no close, not queued', () => {
    const { room, host, peers, tokens, stats } = recoveryRoom(1);
    room.leave(host);
    room.receive(peers[0], signal({ kind: 'candidate', stale: true }));
    expect(peers[0].closed).toBeNull();
    expect(peers[0].types()).toEqual(['welcome', 'host-away']);
    expect(stats.signalsDroppedHostAway).toBe(1);
    const h2 = resume(room, tokens[0]);
    expect(h2.types()).toEqual(['resumed', 'peer-joined']); // no historical signal replayed
    room.receive(peers[0], signal({ kind: 'candidate', fresh: true }));
    expect(h2.last()).toEqual({ type: 'signal', from: 'peer1', data: { kind: 'candidate', fresh: true } });
  });

  it('a peer may leave during grace; with no host, nobody is told', () => {
    const { room, host, peers } = recoveryRoom(1);
    room.leave(host);
    room.leave(peers[0]);
    expect(room.peers.size).toBe(0);
    expect(room.phase).toBe(PHASE.AWAY);
  });
});

describe('G–M. resume', () => {
  it('G/H. a valid resume restores the same room, rotates the token and replays peers', () => {
    const { room, host, peers, tokens, stats } = recoveryRoom(2);
    room.leave(host);
    const h2 = resume(room, tokens[0]);
    expect(h2.closed).toBeNull();
    expect(h2.sent).toEqual([
      { type: 'resumed', version: 0, resumeToken: tokens[1], graceMs: GRACE },
      { type: 'peer-joined', peerId: 'peer1' },
      { type: 'peer-joined', peerId: 'peer2' },
    ]);
    expect(room.phase).toBe(PHASE.ACTIVE);
    expect(room.host).toBe(h2);
    expect(room.graceUntil).toBeNull();
    expect(room.verifier).toBe(resumeVerifier(tokens[1]));
    expect(room.nextDeadline()).toBeNull();
    expect(stats.resumesAccepted).toBe(1);
    // Signaling works both ways after the resume.
    room.receive(h2, hostSignal('peer2'));
    expect(peers[1].last()).toEqual({ type: 'signal', from: 'host', data: { kind: 'description', n: 1 } });
  });

  it('I. the old token is refused after a resume; the new one works', () => {
    const { room, host, tokens } = recoveryRoom(1);
    room.leave(host);
    const h2 = resume(room, tokens[0]);
    room.leave(h2);
    const replay = resume(room, tokens[0]);
    expect(replay.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(replay.sent).toEqual([]);
    const h3 = resume(room, tokens[1]);
    expect(h3.sent[0].type).toBe('resumed');
    expect(h3.sent[0].resumeToken).toBe(tokens[2]);
  });

  it('J. two sockets present the same token: exactly one wins, the other is refused; no peer is disturbed', () => {
    const { room, host, peers, tokens } = recoveryRoom(2);
    room.leave(host);
    const a = fakeConn('a');
    const b = fakeConn('b');
    room.join(a, 'host', 'resume');
    room.join(b, 'host', 'resume');
    room.receive(a, resumeFrame(tokens[0]));
    room.receive(b, resumeFrame(tokens[0]));
    expect(a.sent[0]).toMatchObject({ type: 'resumed', resumeToken: tokens[1] });
    expect(a.closed).toBeNull();
    expect(b.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(b.sent).toEqual([]);
    expect(room.host).toBe(a);
    expect(room.verifier).toBe(resumeVerifier(tokens[1]));
    for (const p of peers) expect(p.closed).toBeNull();
    room.leave(b); // the loser's close callback changes nothing
    expect(room.host).toBe(a);
    expect(room.phase).toBe(PHASE.ACTIVE);
  });

  it('K/L. resume over a still-attached (half-open) host: the new socket wins, the old is closed 4411, and its late close changes nothing', () => {
    const { room, host, peers, tokens, stats } = recoveryRoom(1);
    const h2 = resume(room, tokens[0]);
    expect(h2.sent[0]).toMatchObject({ type: 'resumed', resumeToken: tokens[1] });
    expect(host.closed.code).toBe(CLOSE.HOST_REPLACED);
    expect(peers[0].types()).toEqual(['welcome']); // no host-away, no host-left
    room.leave(host); // the old host's close callback runs later
    expect(room.host).toBe(h2);
    expect(room.phase).toBe(PHASE.ACTIVE);
    expect(room.graceUntil).toBeNull();
    expect(room.verifier).toBe(resumeVerifier(tokens[1]));
    expect(stats.hostAwayTransitions).toBe(0);
    expect(peers[0].closed).toBeNull();
    // The old host's frames are ignored too.
    room.receive(host, hostSignal('peer1'));
    expect(peers[0].types()).toEqual(['welcome']);
  });

  it('M. replay follows membership now: P1 stays, P2 leaves and P3 joins during grace -> P1 and P3, once each', () => {
    const { room, host, peers, tokens } = recoveryRoom(2);
    room.leave(host);
    room.leave(peers[1]);
    const p3 = fakeConn('p3');
    room.join(p3, 'peer');
    const h2 = resume(room, tokens[0]);
    expect(h2.sent.slice(1)).toEqual([
      { type: 'peer-joined', peerId: 'peer1' },
      { type: 'peer-joined', peerId: 'peer3' },
    ]);
  });

  it('T. zero-peer grace: the room is kept with no sockets, and a resume succeeds with no replay', () => {
    const { room, host, peers, tokens } = recoveryRoom(1);
    room.leave(host);
    room.leave(peers[0]);
    expect(room.isEmpty).toBe(false);
    const h2 = resume(room, tokens[0]);
    expect(h2.sent).toEqual([{ type: 'resumed', version: 0, resumeToken: tokens[1], graceMs: GRACE }]);
  });
});

describe('the resume handshake is strict and pre-authentication sockets have no powers', () => {
  it.each([
    ['a wrong token', (t) => resumeFrame(`${t.slice(0, 42)}${t[42] === 'A' ? 'B' : 'A'}`)],
    ['no token', () => JSON.stringify({ type: 'resume' })],
    ['a token of the wrong length', (t) => resumeFrame(t.slice(0, 40))],
    ['an oversized token', (t) => resumeFrame(t.repeat(200))],
    ['a non-string token', () => JSON.stringify({ type: 'resume', token: 12345 })],
    ['malformed base64url', (t) => resumeFrame(`${t.slice(0, 42)}=`)],
    ['extra fields', (t) => JSON.stringify({ type: 'resume', token: t, peerId: 'x' })],
    ['a signal first', () => signal()],
    ['an end first', () => JSON.stringify({ type: 'end' })],
    ['malformed JSON', () => '{"type":'],
    ['a JSON array', () => '[]'],
  ])('%s: 4403, nothing else changes', (_label, frame) => {
    const { room, host, peers, tokens } = recoveryRoom(1);
    room.leave(host);
    const r = fakeConn();
    expect(room.join(r, 'host', 'resume')).toBe(true);
    expect(() => room.receive(r, frame(tokens[0]))).not.toThrow();
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(r.sent).toEqual([]);
    expect(room.phase).toBe(PHASE.AWAY);
    expect(room.verifier).toBe(resumeVerifier(tokens[0]));
    expect(peers[0].closed).toBeNull();
    expect(resume(room, tokens[0]).sent[0].type).toBe('resumed'); // the real token still works
  });

  it('a binary frame from a resume socket is refused', () => {
    const { room, host } = recoveryRoom();
    room.leave(host);
    const r = fakeConn();
    room.join(r, 'host', 'resume');
    room.receive(r, new Uint8Array([1, 2, 3]));
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('before it proves the token, a resume socket gets no peer signals and is not the host', () => {
    const { room, host, peers } = recoveryRoom(1);
    room.leave(host);
    const r = fakeConn();
    room.join(r, 'host', 'resume');
    room.receive(peers[0], signal());
    expect(r.sent).toEqual([]);
    expect(room.host).toBeNull();
    const p2 = fakeConn();
    room.join(p2, 'peer');
    expect(r.sent).toEqual([]); // no peer-joined either
  });

  it('a resume socket that never sends its frame is refused at the handshake deadline', () => {
    const { room, host, clock } = recoveryRoom();
    room.leave(host);
    const r = fakeConn();
    room.join(r, 'host', 'resume');
    expect(room.nextDeadline()).toBe(clock.t + HANDSHAKE);
    clock.t += HANDSHAKE - 1;
    room.onDeadline();
    expect(r.closed).toBeNull();
    clock.t += 1;
    room.onDeadline();
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(room.pending.size).toBe(0);
    expect(room.nextDeadline()).toBe(room.graceUntil);
  });

  it('waiting resume sockets are bounded per room: when full, the oldest goes, not the newcomer (M8)', () => {
    const { room, host, stats } = recoveryRoom();
    room.leave(host);
    const max = RELAY_RECOVERY.maxPendingResumes;
    const waiting = Array.from({ length: max }, () => fakeConn());
    for (const r of waiting) expect(room.join(r, 'host', 'resume')).toBe(true);
    expect(room.pending.size).toBe(max); // limit: all wait
    expect(waiting.every((r) => r.closed === null)).toBe(true);
    const extra = fakeConn();
    expect(room.join(extra, 'host', 'resume')).toBe(true); // limit + 1: accepted ...
    expect(room.pending.size).toBe(max); // ... and the bound holds
    expect(waiting[0].closed.code).toBe(CLOSE.RESUME_REFUSED); // the oldest was refused
    expect(waiting.slice(1).every((r) => r.closed === null)).toBe(true);
    expect(extra.closed).toBeNull();
    expect(stats.resumesEvicted).toBe(1);
    room.leave(waiting[0]); // its close callback finds nothing: the room is unchanged
    expect(room.pending.size).toBe(max);
  });

  it('sockets that open and never send a token cannot keep the real host from resuming (M8)', () => {
    const { room, host, tokens, peers } = recoveryRoom(2);
    room.leave(host);
    // An attacker with the room id keeps the waiting places full, refilling them as they are evicted.
    const squat = () => Array.from({ length: RELAY_RECOVERY.maxPendingResumes }, () => {
      const c = fakeConn('squatter');
      room.join(c, 'host', 'resume');
      return c;
    });
    squat();
    const resumer = resume(room, tokens[0]); // the real host's handshake: open, then its token at once
    expect(resumer.closed).toBeNull();
    expect(resumer.types()).toEqual(['resumed', 'peer-joined', 'peer-joined']);
    expect(room.phase).toBe(PHASE.ACTIVE);
    squat(); // still bounded afterwards, and the resumed host is not among the evicted
    expect(room.pending.size).toBe(RELAY_RECOVERY.maxPendingResumes);
    expect(resumer.closed).toBeNull();
    expect(peers.every((p) => p.closed === null)).toBe(true);
  });

  it('a resume for an unknown room is refused and leaves nothing behind', () => {
    const { room, stats } = setup();
    const r = fakeConn();
    expect(room.join(r, 'host', 'resume')).toBe(false);
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(room.isEmpty).toBe(true);
    expect(stats.resumesRefused).toBe(1);
  });

  it('a token from another room does not work here (same close, no oracle)', () => {
    const one = recoveryRoom();
    const two = recoveryRoom();
    const foreignToken = 'zz'.padEnd(43, 'y');
    two.room.leave(two.host);
    one.room.leave(one.host);
    const r = resume(two.room, foreignToken);
    expect(r.closed).toEqual({ code: CLOSE.RESUME_REFUSED, reason: 'resume refused' });
  });
});

describe('N. explicit end', () => {
  it('ends a recovery room at once: no grace, peers host-left/4410, token gone, tombstone', () => {
    const { room, host, peers, tokens, clock, stats } = recoveryRoom(2);
    room.receive(host, JSON.stringify({ type: 'end' }));
    for (const p of peers) {
      expect(p.types()).toEqual(['welcome', 'host-left']);
      expect(p.closed.code).toBe(CLOSE.HOST_LEFT);
    }
    expect(host.closed.code).toBe(1000);
    expect(room.phase).toBe(PHASE.ENDED);
    expect(room.verifier).toBeNull();
    expect(room.endedUntil).toBe(clock.t + TOMBSTONE);
    expect(stats.explicitEnds).toBe(1);
    expect(stats.hostAwayTransitions).toBe(0);
    room.leave(host); // the stale close callback can not turn ENDED into HOST-AWAY
    expect(room.phase).toBe(PHASE.ENDED);
    expect(stats.hostAwayTransitions).toBe(0);
    expect(resume(room, tokens[0]).closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('a peer can not end the room', () => {
    const { room, peers } = recoveryRoom(1);
    room.receive(peers[0], JSON.stringify({ type: 'end' }));
    expect(peers[0].closed.code).toBe(CLOSE.BAD_REQUEST);
    expect(room.phase).toBe(PHASE.ACTIVE);
  });

  it('an end also refuses resume sockets still in their handshake', () => {
    const { room, host } = recoveryRoom();
    const r = fakeConn();
    room.join(r, 'host', 'resume');
    room.receive(host, JSON.stringify({ type: 'end' }));
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
  });
});

describe('O–S. grace expiry and tombstones', () => {
  it('O. expiry closes every peer with 4408 (no host-left), forgets the token and tombstones the id', () => {
    const { room, host, peers, clock, stats } = recoveryRoom(2);
    room.leave(host);
    const graceUntil = room.graceUntil;
    clock.t = graceUntil;
    room.onDeadline();
    for (const p of peers) {
      expect(p.closed.code).toBe(CLOSE.HOST_EXPIRED);
      expect(p.types()).toEqual(['welcome', 'host-away']);
    }
    expect(room.phase).toBe(PHASE.ENDED);
    expect(room.verifier).toBeNull();
    expect(room.endedUntil).toBe(graceUntil + TOMBSTONE);
    expect(stats.graceExpired).toBe(1);
  });

  it('P. resume just before the deadline wins; the deadline callback afterwards does nothing', () => {
    const { room, host, peers, tokens, clock } = recoveryRoom(1);
    room.leave(host);
    clock.t = room.graceUntil - 1;
    const h2 = resume(room, tokens[0]);
    clock.t += 1;
    room.onDeadline(); // the timer armed for the old grace fires
    expect(room.phase).toBe(PHASE.ACTIVE);
    expect(room.host).toBe(h2);
    expect(peers[0].closed).toBeNull();
  });

  it('Q. the deadline first: expiry wins and a resume afterwards is refused', () => {
    const { room, host, peers, tokens, clock } = recoveryRoom(1);
    room.leave(host);
    clock.t = room.graceUntil;
    room.onDeadline();
    const r = resume(room, tokens[0]);
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(peers[0].closed.code).toBe(CLOSE.HOST_EXPIRED);
  });

  it('Q. a resume at the deadline before the timer has fired is still refused: the clock decides, not timer order', () => {
    const { room, host, peers, tokens, clock } = recoveryRoom(1);
    room.leave(host);
    const r = fakeConn();
    room.join(r, 'host', 'resume');
    clock.t = room.graceUntil;
    room.receive(r, resumeFrame(tokens[0]));
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect(r.sent).toEqual([]);
    expect(peers[0].closed.code).toBe(CLOSE.HOST_EXPIRED);
    expect(room.phase).toBe(PHASE.ENDED);
  });

  it('R. a tombstone refuses a new host (4409), a recover host, a peer (4410) and a resume (4403)', () => {
    const { room, host, tokens } = recoveryRoom();
    room.receive(host, JSON.stringify({ type: 'end' }));
    const cases = [
      [undefined, 'host', CLOSE.HOST_EXISTS],
      ['recover', 'host', CLOSE.HOST_EXISTS],
      [undefined, 'peer', CLOSE.HOST_LEFT],
    ];
    for (const [mode, role, code] of cases) {
      const c = fakeConn();
      expect(room.join(c, role, mode)).toBe(false);
      expect(c.closed.code).toBe(code);
    }
    expect(resume(room, tokens[0]).closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('S. a tombstone expires: the room goes back to idle and empty (the runtime forgets it)', () => {
    const { room, host, clock } = recoveryRoom();
    room.receive(host, JSON.stringify({ type: 'end' }));
    room.leave(host);
    expect(room.isEmpty).toBe(false);
    expect(room.nextDeadline()).toBe(clock.t + TOMBSTONE);
    clock.t += TOMBSTONE - 1;
    room.onDeadline();
    expect(room.phase).toBe(PHASE.ENDED);
    clock.t += 1;
    room.onDeadline();
    expect(room.phase).toBe(PHASE.IDLE);
    expect(room.isEmpty).toBe(true);
    expect(room.nextDeadline()).toBeNull();
    expect(room.durableRecord()).toBeNull();
  });

  it('state transitions: IDLE -> ACTIVE -> AWAY -> ACTIVE -> AWAY -> ENDED -> IDLE', () => {
    const { room, host, tokens, clock } = recoveryRoom(1);
    const seen = [room.phase];
    room.leave(host);
    seen.push(room.phase);
    const h2 = resume(room, tokens[0]);
    seen.push(room.phase);
    room.leave(h2);
    seen.push(room.phase);
    clock.t = room.graceUntil;
    room.onDeadline();
    seen.push(room.phase);
    clock.t = room.endedUntil;
    room.onDeadline();
    seen.push(room.phase);
    expect(seen).toEqual([PHASE.ACTIVE, PHASE.AWAY, PHASE.ACTIVE, PHASE.AWAY, PHASE.ENDED, PHASE.IDLE]);
  });
});

describe('durable record and restore (what a Durable Object keeps)', () => {
  it('records phase, verifier and deadlines; never the raw token; nothing for legacy rooms', () => {
    const { room, host, tokens } = recoveryRoom();
    expect(room.durableRecord()).toEqual({ v: 1, phase: 'active', verifier: resumeVerifier(tokens[0]) });
    room.leave(host);
    expect(room.durableRecord()).toEqual({ v: 1, phase: 'away', verifier: resumeVerifier(tokens[0]), graceUntil: room.graceUntil });
    for (const record of [room.durableRecord()]) expect(JSON.stringify(record)).not.toContain(tokens[0]);
  });

  it('a restored away room accepts the token, then rotates it', () => {
    const a = recoveryRoom();
    a.room.leave(a.host);
    const record = a.room.durableRecord();
    const b = setup();
    b.clock.t = a.clock.t + 1000;
    b.room.restore(JSON.parse(JSON.stringify(record)));
    expect(b.room.phase).toBe(PHASE.AWAY);
    expect(b.room.graceUntil).toBe(record.graceUntil);
    const h = resume(b.room, a.tokens[0]);
    expect(h.sent).toEqual([{ type: 'resumed', version: 0, resumeToken: b.tokens[0], graceMs: GRACE }]);
  });

  it('a restored active record (the runtime lost the host socket) starts the grace now', () => {
    const a = recoveryRoom();
    const b = setup();
    b.room.restore(a.room.durableRecord());
    expect(b.room.phase).toBe(PHASE.AWAY);
    expect(b.room.graceUntil).toBe(b.clock.t + GRACE);
  });

  it('a record restored after its grace passed is expired (tombstone from the stored deadline)', () => {
    const a = recoveryRoom();
    a.room.leave(a.host);
    const record = a.room.durableRecord();
    const b = setup();
    b.clock.t = record.graceUntil + 5;
    b.room.restore(record);
    expect(b.room.phase).toBe(PHASE.ENDED);
    expect(b.room.endedUntil).toBe(record.graceUntil + TOMBSTONE);
    expect(resume(b.room, a.tokens[0]).closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('a tombstone record restores as ended until it expires; malformed records are ignored', () => {
    const b = setup();
    b.room.restore({ v: 1, phase: 'ended', endedUntil: b.clock.t + 10 });
    expect(b.room.phase).toBe(PHASE.ENDED);
    const c = setup();
    c.room.restore({ v: 1, phase: 'ended', endedUntil: c.clock.t - 1 });
    expect(c.room.phase).toBe(PHASE.IDLE);
    for (const bad of [null, {}, { v: 2, phase: 'away' }, { v: 1, phase: 'away', verifier: 'nothex' }, { v: 1, phase: 'away', verifier: 'a'.repeat(64), graceUntil: 'x' }]) {
      const d = setup();
      d.room.restore(bad);
      // An away record with a valid verifier but no graceUntil starts a fresh grace; everything else is ignored.
      expect([PHASE.IDLE, PHASE.AWAY]).toContain(d.room.phase);
    }
    const e = setup();
    e.room.restore({ v: 1, phase: 'away', verifier: 'nothex', graceUntil: 1 });
    expect(e.room.phase).toBe(PHASE.IDLE);
  });
});
