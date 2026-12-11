import { describe, it, expect } from 'vitest';
import { RelayRoom, CLOSE, RELAY_LIMITS, ROOM_ID_PATTERN, parseRoomRequest } from '../../relay/room-core.mjs';
import { ROOM_ID_PATTERN as CLIENT_ROOM_ID_PATTERN } from '../../js/modules/live-share/room-id.js';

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
    last() {
      return this.sent[this.sent.length - 1];
    },
  };
}

function roomWithIds(options = {}) {
  let n = 0;
  return new RelayRoom({ createPeerId: () => `peer${++n}`, ...options });
}

function hostAndPeer() {
  const room = roomWithIds();
  const host = fakeConn();
  const peer = fakeConn();
  room.join(host, 'host');
  room.join(peer, 'peer');
  return { room, host, peer };
}

const offer = { kind: 'description', description: { type: 'offer', sdp: 'v=0 offer' } };
const answer = { kind: 'description', description: { type: 'answer', sdp: 'v=0 answer' } };
const candidate = { kind: 'candidate', candidate: { candidate: 'candidate:1 1 udp 1 x 1 typ host', sdpMid: '0', sdpMLineIndex: 0 } };

describe('relay room: registration and join', () => {
  it('registers a host', () => {
    const room = roomWithIds();
    const host = fakeConn();
    expect(room.join(host, 'host')).toBe(true);
    expect(host.sent).toEqual([{ type: 'registered', version: 0 }]);
    expect(host.closed).toBeNull();
  });

  it('refuses a second host for the same room', () => {
    const room = roomWithIds();
    room.join(fakeConn(), 'host');
    const second = fakeConn();
    expect(room.join(second, 'host')).toBe(false);
    expect(second.closed.code).toBe(CLOSE.HOST_EXISTS);
  });

  it('welcomes a peer and tells the host', () => {
    const { host, peer } = hostAndPeer();
    expect(peer.sent).toEqual([{ type: 'welcome', peerId: 'peer1', version: 0 }]);
    expect(host.last()).toEqual({ type: 'peer-joined', peerId: 'peer1' });
  });

  it('rejects a peer when the room has no host (unknown room)', () => {
    const room = roomWithIds();
    const peer = fakeConn();
    expect(room.join(peer, 'peer')).toBe(false);
    expect(peer.closed.code).toBe(CLOSE.NO_HOST);
    expect(peer.sent).toEqual([]);
    expect(room.isEmpty).toBe(true);
  });

  it('rooms take 8 players (5B.2): a ninth is refused with ROOM_FULL and the others are unaffected', () => {
    expect(RELAY_LIMITS.maxPeersPerRoom).toBe(8);
    const { room, host, peer } = hostAndPeer(); // default limits, as both relays use them
    const others = Array.from({ length: 7 }, () => fakeConn());
    for (const conn of others) expect(room.join(conn, 'peer')).toBe(true);
    expect(room.peers.size).toBe(8);
    const hostFrames = host.sent.length;

    const ninth = fakeConn();
    expect(room.join(ninth, 'peer')).toBe(false);
    expect(ninth.closed).toEqual({ code: CLOSE.ROOM_FULL, reason: 'room is full' });
    expect(ninth.sent).toEqual([]);
    expect(host.sent.length).toBe(hostFrames); // the host never hears about the refused player
    for (const conn of others) expect(conn.closed).toBeNull();
    // A place frees up when one leaves.
    room.leave(others[0]);
    expect(room.join(fakeConn(), 'peer')).toBe(true);

    expect(host.closed).toBeNull();
    expect(peer.closed).toBeNull();
    room.receive(host, JSON.stringify({ type: 'signal', to: 'peer1', data: offer }));
    expect(peer.last()).toEqual({ type: 'signal', from: 'host', data: offer });
    room.receive(peer, JSON.stringify({ type: 'signal', data: answer }));
    expect(host.last()).toEqual({ type: 'signal', from: 'peer1', data: answer });
  });

  it('a player can join again once the first has left', () => {
    const { room, peer } = hostAndPeer();
    room.leave(peer);
    expect(room.join(fakeConn(), 'peer')).toBe(true);
  });

  it('rejects an unknown role', () => {
    const conn = fakeConn();
    expect(roomWithIds().join(conn, 'admin')).toBe(false);
    expect(conn.closed.code).toBe(CLOSE.BAD_REQUEST);
  });
});

describe('relay room: signal relay', () => {
  it('relays an offer from host to the addressed peer', () => {
    const { room, host, peer } = hostAndPeer();
    room.receive(host, JSON.stringify({ type: 'signal', to: 'peer1', data: offer }));
    expect(peer.last()).toEqual({ type: 'signal', from: 'host', data: offer });
  });

  it('relays an answer from peer to host, tagged with the peer id', () => {
    const { room, host, peer } = hostAndPeer();
    room.receive(peer, JSON.stringify({ type: 'signal', data: answer }));
    expect(host.last()).toEqual({ type: 'signal', from: 'peer1', data: answer });
  });

  it('relays ICE candidates both ways', () => {
    const { room, host, peer } = hostAndPeer();
    room.receive(host, JSON.stringify({ type: 'signal', to: 'peer1', data: candidate }));
    room.receive(peer, JSON.stringify({ type: 'signal', data: candidate }));
    expect(peer.last()).toEqual({ type: 'signal', from: 'host', data: candidate });
    expect(host.last()).toEqual({ type: 'signal', from: 'peer1', data: candidate });
  });

  it('a peer cannot address anyone but the host (rooms configured for two players)', () => {
    const room = roomWithIds({ limits: { ...RELAY_LIMITS, maxPeersPerRoom: 2 } });
    const host = fakeConn();
    const a = fakeConn();
    const b = fakeConn();
    room.join(host, 'host');
    room.join(a, 'peer');
    room.join(b, 'peer');
    const before = b.sent.length;
    room.receive(a, JSON.stringify({ type: 'signal', to: 'peer2', data: offer }));
    expect(b.sent.length).toBe(before);
    expect(host.last()).toEqual({ type: 'signal', from: 'peer1', data: offer });
  });

  it('answers a signal for an unknown peer with a non-fatal error', () => {
    const { room, host } = hostAndPeer();
    room.receive(host, JSON.stringify({ type: 'signal', to: 'nobody', data: offer }));
    expect(host.last()).toMatchObject({ type: 'error', code: 'unknown-peer' });
    expect(host.closed).toBeNull();
  });
});

describe('relay room: validation and limits', () => {
  it.each([
    ['malformed JSON', '{not json'],
    ['a non-object', '[1,2]'],
    ['an unknown type', JSON.stringify({ type: 'broadcast', data: {} })],
    ['a signal without data', JSON.stringify({ type: 'signal' })],
  ])('closes a connection that sends %s', (_label, raw) => {
    const { room, host, peer } = hostAndPeer();
    room.receive(peer, raw);
    expect(peer.closed.code).toBe(CLOSE.BAD_REQUEST);
    expect(host.last()).toEqual({ type: 'peer-left', peerId: 'peer1' });
  });

  it('closes a connection that sends a binary frame', () => {
    const { room, peer } = hostAndPeer();
    room.receive(peer, new Uint8Array([1, 2, 3]));
    expect(peer.closed.code).toBe(CLOSE.BAD_REQUEST);
  });

  it('closes a connection that sends an oversized message', () => {
    const { room, peer } = hostAndPeer();
    const huge = JSON.stringify({ type: 'signal', data: { pad: 'x'.repeat(RELAY_LIMITS.maxMessageBytes) } });
    room.receive(peer, huge);
    expect(peer.closed.code).toBe(CLOSE.TOO_LARGE);
  });

  it("the host's bucket scales with the room size; a player's does not", () => {
    let now = 0;
    const room = new RelayRoom({ now: () => now, limits: { ...RELAY_LIMITS, rateBurst: 3, rateRefillPerSecond: 1, maxPeersPerRoom: 4 } });
    const host = fakeConn();
    const peer = fakeConn();
    room.join(host, 'host');
    room.join(peer, 'peer');
    const to = peer.sent[0].peerId;
    const fromHost = JSON.stringify({ type: 'signal', to, data: candidate });
    for (let i = 0; i < 12; i++) room.receive(host, fromHost); // 3 x 4
    expect(host.closed).toBeNull();
    now = 1000; // 4 tokens back for the host (1/s x 4)
    for (let i = 0; i < 4; i++) room.receive(host, fromHost);
    expect(host.closed).toBeNull();
    room.receive(host, fromHost);
    expect(host.closed.code).toBe(CLOSE.RATE_LIMITED);
    const fromPeer = JSON.stringify({ type: 'signal', data: candidate });
    const room2 = new RelayRoom({ now: () => now, limits: { ...RELAY_LIMITS, rateBurst: 3, rateRefillPerSecond: 1, maxPeersPerRoom: 4 } });
    const h2 = fakeConn();
    const p2 = fakeConn();
    room2.join(h2, 'host');
    room2.join(p2, 'peer');
    for (let i = 0; i < 3; i++) room2.receive(p2, fromPeer);
    expect(p2.closed).toBeNull();
    room2.receive(p2, fromPeer);
    expect(p2.closed.code).toBe(CLOSE.RATE_LIMITED);
  });

  it('rate-limits a flood and refills over time', () => {
    let now = 0;
    const room = new RelayRoom({ now: () => now, createPeerId: () => 'p', limits: { ...RELAY_LIMITS, rateBurst: 3, rateRefillPerSecond: 1 } });
    const host = fakeConn();
    const peer = fakeConn();
    room.join(host, 'host');
    room.join(peer, 'peer');
    const msg = JSON.stringify({ type: 'signal', data: candidate });
    room.receive(peer, msg);
    room.receive(peer, msg);
    room.receive(peer, msg);
    now = 1000; // one token back
    room.receive(peer, msg);
    expect(peer.closed).toBeNull();
    room.receive(peer, msg);
    expect(peer.closed.code).toBe(CLOSE.RATE_LIMITED);
  });

  it('ignores frames from connections it does not know', () => {
    const { room, host } = hostAndPeer();
    const stranger = fakeConn();
    const before = host.sent.length;
    room.receive(stranger, JSON.stringify({ type: 'signal', data: offer }));
    expect(host.sent.length).toBe(before);
  });
});

describe('relay room: disconnect and cleanup', () => {
  it('tells the host when a peer leaves', () => {
    const { room, host, peer } = hostAndPeer();
    room.leave(peer);
    expect(host.last()).toEqual({ type: 'peer-left', peerId: 'peer1' });
    expect(room.peers.size).toBe(0);
  });

  it('tells and closes every peer when the host leaves, leaving the room empty', () => {
    const { room, host, peer } = hostAndPeer();
    room.leave(host);
    expect(peer.last()).toEqual({ type: 'host-left' });
    expect(peer.closed.code).toBe(CLOSE.HOST_LEFT);
    expect(room.isEmpty).toBe(true);
  });

  it('a room whose host left accepts a new host (the old id is just free again)', () => {
    const { room, host } = hostAndPeer();
    room.leave(host);
    expect(room.join(fakeConn(), 'host')).toBe(true);
  });

  it('leaving twice is harmless', () => {
    const { room, peer } = hostAndPeer();
    room.leave(peer);
    expect(() => room.leave(peer)).not.toThrow();
  });
});

describe('relay request parsing', () => {
  const id = 'AbCdEfGhIjKlMnOpQrStUv';

  it('accepts a room path with a role', () => {
    expect(parseRoomRequest(new URL(`https://r.test/rooms/${id}?role=host`))).toEqual({ roomId: id, role: 'host' });
    expect(parseRoomRequest(new URL(`https://r.test/rooms/${id}?role=peer`))).toEqual({ roomId: id, role: 'peer' });
  });

  it.each([
    ['a short id', '/rooms/abc?role=host'],
    ['an id with bad characters', `/rooms/${id.slice(0, 21)}!?role=host`],
    ['a missing role', `/rooms/${id}`],
    ['an unknown role', `/rooms/${id}?role=dm`],
    ['another path', `/other/${id}?role=host`],
  ])('rejects %s', (_label, path) => {
    expect(parseRoomRequest(new URL(`https://r.test${path}`))).toBeNull();
  });

  it('uses the same room id pattern as the browser client', () => {
    expect(CLIENT_ROOM_ID_PATTERN.source).toBe(ROOM_ID_PATTERN.source);
  });
});

// Milestone 8: a room's peer-join budget. Every accepted join costs the host a TURN fetch, an
// RTCPeerConnection and an offer, so connect/disconnect loops are bounded per room.
describe('relay room: peer-join budget (Milestone 8)', () => {
  const peerJoinLoop = (room, n) => {
    const results = [];
    for (let i = 0; i < n; i++) {
      const c = fakeConn();
      results.push({ ok: room.join(c, 'peer'), c });
      room.leave(c); // connect and disconnect at once: the churn being bounded
    }
    return results;
  };

  it('default budget: a full table plus a round of reconnects (8 + 8 + 16 spare), then 1 join per 2 s', () => {
    expect(RELAY_LIMITS.joinBurst).toBe(32);
    expect(RELAY_LIMITS.joinRefillPerSecond).toBe(0.5);
  });

  it('exact boundary: limit - 1 and limit joins pass, limit + 1 is refused with RATE_LIMITED; healthy peers stay', () => {
    let now = 0;
    const room = roomWithIds({ now: () => now });
    const host = fakeConn();
    room.join(host, 'host');
    const healthy = fakeConn();
    expect(room.join(healthy, 'peer')).toBe(true); // join 1
    const churn = peerJoinLoop(room, RELAY_LIMITS.joinBurst - 2); // joins 2 .. limit - 1
    expect(churn.every((r) => r.ok)).toBe(true);
    const last = fakeConn();
    expect(room.join(last, 'peer')).toBe(true); // join = limit
    const over = fakeConn();
    const hostFrames = host.sent.length;
    expect(room.join(over, 'peer')).toBe(false); // limit + 1
    expect(over.closed).toEqual({ code: CLOSE.RATE_LIMITED, reason: 'too many joins' });
    expect(over.sent).toEqual([]);
    expect(host.sent.length).toBe(hostFrames); // the host hears nothing of a refused join
    expect(room.stats.joinsRateLimited).toBe(1);
    expect(healthy.closed).toBeNull();
    expect(last.closed).toBeNull();
    expect(host.closed).toBeNull();
    // Healthy connections keep signalling.
    room.receive(healthy, JSON.stringify({ type: 'signal', data: candidate }));
    expect(host.last()).toMatchObject({ type: 'signal', from: healthy.sent[0].peerId });
    // Refill: 1 token per 2 s, never more than the burst.
    now = 1999;
    expect(room.join(fakeConn(), 'peer')).toBe(false);
    now = 2000;
    expect(room.join(fakeConn(), 'peer')).toBe(true);
    expect(room.join(fakeConn(), 'peer')).toBe(false);
    now = 10 * 60 * 1000;
    const after = peerJoinLoop(room, RELAY_LIMITS.joinBurst + 1);
    expect(after.filter((r) => r.ok).length).toBe(RELAY_LIMITS.joinBurst); // a full bucket again, never more
  });

  it('refusals for a full room or no host spend nothing; the budget is per room', () => {
    const limits = { ...RELAY_LIMITS, joinBurst: 2, maxPeersPerRoom: 1 };
    const room = roomWithIds({ now: () => 0, limits });
    room.join(fakeConn(), 'host');
    expect(room.join(fakeConn(), 'peer')).toBe(true); // 1 token left
    for (let i = 0; i < 5; i++) expect(room.join(fakeConn(), 'peer')).toBe(false); // full: ROOM_FULL
    expect(room.stats.joinsRateLimited).toBe(0);
    const empty = roomWithIds({ now: () => 0, limits });
    for (let i = 0; i < 5; i++) expect(empty.join(fakeConn(), 'peer')).toBe(false); // NO_HOST
    // Another room's churn is not this room's problem.
    const a = roomWithIds({ now: () => 0, limits: { ...RELAY_LIMITS, joinBurst: 2 } });
    const b = roomWithIds({ now: () => 0, limits: { ...RELAY_LIMITS, joinBurst: 2 } });
    a.join(fakeConn(), 'host');
    b.join(fakeConn(), 'host');
    expect(peerJoinLoop(a, 3).map((r) => r.ok)).toEqual([true, true, false]);
    expect(peerJoinLoop(b, 2).map((r) => r.ok)).toEqual([true, true]);
  });

  it('a clock that goes backwards refills nothing', () => {
    let now = 5000;
    const room = roomWithIds({ now: () => now, limits: { ...RELAY_LIMITS, joinBurst: 1 } });
    room.join(fakeConn(), 'host');
    expect(peerJoinLoop(room, 1)[0].ok).toBe(true);
    now = 0;
    expect(room.join(fakeConn(), 'peer')).toBe(false);
  });
});
