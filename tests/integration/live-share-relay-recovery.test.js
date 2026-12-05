// @vitest-environment node
//
// Milestone 7B over real WebSockets: the local Node relay with shortened recovery timing, driven by
// the browser SignalingClient and HostSession (the `ws` package standing in for the browser's
// WebSocket). Recovery is opt-in; the legacy lifecycle must not change.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { startRelay } from '../../relay/node-relay.mjs';
import { RELAY_RECOVERY, PHASE } from '../../relay/room-core.mjs';
import { SignalingClient } from '../../js/modules/live-share/signaling-client.js';
import { HostSession } from '../../js/modules/live-share/host-session.js';
import { generateRoomId } from '../../js/modules/live-share/room-id.js';
import { RESUME_TOKEN_PATTERN } from '../../js/modules/live-share/protocol.js';

const GRACE = 600;
const recovery = { ...RELAY_RECOVERY, hostGraceMs: GRACE, resumeHandshakeMs: 400, tombstoneMs: 1500 };

let relay;
let relayUrl;
const open = [];

beforeAll(async () => {
  relay = await startRelay({ port: 0, host: '127.0.0.1', turnEnv: {}, recovery });
  relayUrl = `ws://127.0.0.1:${relay.port}`;
});

afterAll(async () => {
  for (const c of open) c.close();
  await relay.close();
});

async function until(check, timeout = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function client(options) {
  const c = new SignalingClient({ relayUrl, WebSocketImpl: WebSocket, connectTimeoutMs: 3000, ...options });
  c.events = [];
  for (const type of ['ready', 'peer-joined', 'peer-left', 'signal', 'host-away', 'closed']) c.on(type, (d) => c.events.push({ type, ...d }));
  open.push(c);
  return c;
}

async function ready(c) {
  c.connect();
  await until(() => c.state !== 'connecting');
  return c;
}

const closedWith = (c) => c.events.find((e) => e.type === 'closed');
// The host's socket disappears without a close handshake (a crashed or killed tab).
const vanish = (c) => c.ws.terminate();

describe('7B over real WebSockets', () => {
  it('legacy host: an abrupt close ends the room at once (host-left, room forgotten, no host-away)', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host' }));
    expect(host.resumeToken).toBeNull();
    const peer = await ready(client({ roomId, role: 'peer' }));
    expect(peer.events[0]).toEqual({ type: 'ready', peerId: peer.peerId, hostAway: false });
    vanish(host);
    await until(() => peer.state === 'closed');
    expect(closedWith(peer).error.code).toBe('host-left');
    expect(peer.events.some((e) => e.type === 'host-away')).toBe(false);
    await until(() => !relay.rooms.has(roomId));
  });

  it('recovery room: registration, abrupt loss, peers kept, new peer, resume with replay, signaling after', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    const tokenA = host.resumeToken;
    expect(tokenA).toMatch(RESUME_TOKEN_PATTERN);
    expect(host.graceMs).toBe(GRACE);
    const p1 = await ready(client({ roomId, role: 'peer' }));
    expect(p1.hostAway).toBe(false);

    vanish(host);
    await until(() => p1.events.some((e) => e.type === 'host-away'));
    expect(p1.events.find((e) => e.type === 'host-away')).toEqual({ type: 'host-away', graceMs: GRACE });
    expect(p1.state).toBe('ready');
    expect(relay.rooms.get(roomId).phase).toBe(PHASE.AWAY);

    const p2 = await ready(client({ roomId, role: 'peer' }));
    expect(p2.state).toBe('ready');
    expect(p2.events[0]).toMatchObject({ type: 'ready', hostAway: true });
    expect(p2.sendSignal({ kind: 'candidate', early: true })).toBe(true); // dropped by the relay

    const h2 = client({ roomId, role: 'host', resumeToken: tokenA });
    h2.connect();
    await until(() => h2.events.filter((e) => e.type === 'peer-joined').length === 2);
    expect(h2.events[0]).toEqual({ type: 'ready', peerId: null, resumed: true });
    expect(h2.events.filter((e) => e.type === 'peer-joined').map((e) => e.peerId).sort()).toEqual([p1.peerId, p2.peerId].sort());
    expect(h2.events.some((e) => e.type === 'signal')).toBe(false); // nothing queued during grace
    expect(h2.resumeToken).toMatch(RESUME_TOKEN_PATTERN);
    expect(h2.resumeToken).not.toBe(tokenA);

    h2.sendSignal({ kind: 'description', n: 1 }, p1.peerId);
    await until(() => p1.events.some((e) => e.type === 'signal'));
    expect(p1.hostAway).toBe(false);
    p2.sendSignal({ kind: 'candidate', n: 2 });
    await until(() => h2.events.some((e) => e.type === 'signal'));
    expect(h2.events.find((e) => e.type === 'signal')).toEqual({ type: 'signal', from: p2.peerId, data: { kind: 'candidate', n: 2 } });

    // The old token no longer resumes.
    const replay = await ready(client({ roomId, role: 'host', resumeToken: tokenA }));
    await until(() => replay.state === 'closed');
    expect(closedWith(replay).error.code).toBe('resume-refused');
    expect(h2.state).toBe('ready');
  });

  it('explicit end: peers hear host-left at once, no grace, and the room id is tombstoned', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    const token = host.resumeToken;
    const peer = await ready(client({ roomId, role: 'peer' }));
    host.end();
    await until(() => peer.state === 'closed');
    expect(closedWith(peer).error.code).toBe('host-left');
    expect(peer.events.some((e) => e.type === 'host-away')).toBe(false);
    expect(relay.rooms.get(roomId).phase).toBe(PHASE.ENDED);
    const r = await ready(client({ roomId, role: 'host', resumeToken: token }));
    await until(() => r.state === 'closed');
    expect(closedWith(r).error.code).toBe('resume-refused');
    const hijack = await ready(client({ roomId, role: 'host' }));
    await until(() => hijack.state === 'closed');
    expect(closedWith(hijack).error.code).toBe('host-exists');
  });

  it('grace expiry: peers are closed with host-expired; the token is refused afterwards', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    const peer = await ready(client({ roomId, role: 'peer' }));
    vanish(host);
    await until(() => peer.state === 'closed', GRACE + 2000);
    expect(closedWith(peer).error.code).toBe('host-expired');
    const r = await ready(client({ roomId, role: 'host', resumeToken: host.resumeToken }));
    await until(() => r.state === 'closed');
    expect(closedWith(r).error.code).toBe('resume-refused');
  });

  it('a tombstone expires and the room is forgotten by the relay', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    host.end();
    await until(() => relay.rooms.get(roomId)?.phase === PHASE.ENDED);
    await until(() => !relay.rooms.has(roomId), recovery.tombstoneMs + 2000);
  });

  it('invalid resume (wrong token, unknown room) is refused with the same code', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    const wrong = `${host.resumeToken.slice(0, 42)}${host.resumeToken.endsWith('A') ? 'B' : 'A'}`;
    for (const target of [roomId, generateRoomId()]) {
      const r = await ready(client({ roomId: target, role: 'host', resumeToken: wrong }));
      await until(() => r.state === 'closed');
      expect(closedWith(r).error.code).toBe('resume-refused');
    }
    expect(host.state).toBe('ready');
  });

  it('a resume socket that never proves the token is refused at the handshake deadline', async () => {
    const roomId = generateRoomId();
    await ready(client({ roomId, role: 'host', recover: true }));
    const raw = new WebSocket(`${relayUrl}/rooms/${roomId}?role=host&resume=1`);
    const code = await new Promise((resolve) => raw.on('close', (c) => resolve(c)));
    expect(code).toBe(4403);
  });

  it('a resume while the old host is still attached replaces it (host-replaced); peers are undisturbed', async () => {
    const roomId = generateRoomId();
    const host = await ready(client({ roomId, role: 'host', recover: true }));
    const peer = await ready(client({ roomId, role: 'peer' }));
    const h2 = client({ roomId, role: 'host', resumeToken: host.resumeToken });
    h2.connect();
    await until(() => h2.events.some((e) => e.type === 'peer-joined'));
    await until(() => host.state === 'closed');
    expect(closedWith(host).error.code).toBe('host-replaced');
    await new Promise((r) => setTimeout(r, 50));
    expect(peer.state).toBe('ready');
    expect(peer.events.some((e) => e.type === 'host-away')).toBe(false);
    expect(relay.rooms.get(roomId).phase).toBe(PHASE.ACTIVE);
  });

  it('the Node relay bounds its tombstones (oldest forgotten first)', async () => {
    const small = await startRelay({ port: 0, host: '127.0.0.1', turnEnv: {}, recovery, maxTombstones: 2 });
    try {
      const url = `ws://127.0.0.1:${small.port}`;
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const roomId = generateRoomId();
        ids.push(roomId);
        const h = new SignalingClient({ relayUrl: url, roomId, role: 'host', recover: true, WebSocketImpl: WebSocket });
        h.connect();
        await until(() => h.state === 'ready');
        h.end();
        await until(() => small.rooms.get(roomId)?.phase === PHASE.ENDED);
      }
      expect([...small.rooms.keys()]).toEqual(ids.slice(1));
    } finally {
      await small.close();
    }
  });
});

describe('HostSession over the relay (7B)', () => {
  const fakeLinks = () => {
    const links = [];
    return {
      links,
      createLink: ({ sendSignal }) => {
        const link = { sendSignal, closed: false, start() {}, handleSignal() {}, close() { this.closed = true; }, on() {} };
        links.push(link);
        return link;
      },
    };
  };
  const session = (extra = {}) => {
    const { links, createLink } = fakeLinks();
    const s = new HostSession({
      relayUrl,
      resolveIce: async () => ({ iceServers: [], turn: 'unavailable' }),
      createSignaling: (o) => new SignalingClient({ ...o, WebSocketImpl: WebSocket, connectTimeoutMs: 3000 }),
      createLink,
      ...extra,
    });
    s.links = links;
    return s;
  };

  it('default (no recovery option): a legacy room; end() ends it at once and the relay forgets it', async () => {
    const s = session();
    const roomId = s.start();
    await until(() => s.signaling.state === 'ready');
    expect(s.resumeToken).toBeNull();
    const peer = await ready(client({ roomId, role: 'peer' }));
    s.end();
    await until(() => peer.state === 'closed');
    expect(closedWith(peer).error.code).toBe('host-left');
    await until(() => !relay.rooms.has(roomId));
  });

  it('recovery: true opts in; end() sends `end` before closing, so the room ends at once, never in grace', async () => {
    const s = session({ recovery: true });
    const roomId = s.start();
    await until(() => s.signaling.state === 'ready');
    expect(s.resumeToken).toMatch(RESUME_TOKEN_PATTERN);
    expect(s.graceMs).toBe(GRACE);
    const peer = await ready(client({ roomId, role: 'peer' }));
    s.end();
    await until(() => peer.state === 'closed');
    expect(closedWith(peer).error.code).toBe('host-left');
    expect(relay.rooms.get(roomId).phase).toBe(PHASE.ENDED);
    expect(relay.stats.explicitEnds).toBeGreaterThan(0);
  });

  it('resume(): a new HostSession takes the room back; peer-joined replay prepares links through the normal path', async () => {
    const first = session({ recovery: true });
    const roomId = first.start();
    await until(() => first.signaling.state === 'ready');
    const peer = await ready(client({ roomId, role: 'peer' }));
    await until(() => first.links.length === 1);
    vanish(first.signaling);
    await until(() => peer.hostAway);

    const second = session();
    const joined = [];
    const readies = [];
    second.on('peer-joined', ({ peerId }) => joined.push(peerId));
    second.on('ready', (d) => readies.push(d));
    expect(second.resume({ roomId, resumeToken: first.resumeToken })).toBe(roomId);
    await until(() => second.links.length === 1);
    expect(readies).toEqual([{ resumed: true }]);
    expect(joined).toEqual([peer.peerId]);
    expect(second.resumeToken).toMatch(RESUME_TOKEN_PATTERN);
    expect(second.resumeToken).not.toBe(first.resumeToken);
    // The replayed peer's link signals through the resumed socket.
    second.links[0].sendSignal({ kind: 'description', n: 7 });
    await until(() => peer.events.some((e) => e.type === 'signal'));
    second.end();
  });
});
