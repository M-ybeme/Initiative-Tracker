// @vitest-environment node
//
// Milestone 7B: the Cloudflare relay's Durable Object (relay/cloudflare/worker.mjs) with recovery.
//
// There is no workerd/Miniflare in this repository, so this drives the real RelayRoomObject class with
// a fake Durable Object context: an in-memory storage with the KV + alarm API the class uses
// (get/put/delete/setAlarm/deleteAlarm), blockConcurrencyWhile, and fake server-side WebSockets.
// Eviction is simulated the way the runtime does it: the object (and all its memory) is dropped and a
// new instance is constructed over the same storage, with no sockets. What this can not prove is the
// runtime's own behavior (output gates, alarm delivery, eviction timing): see the 7B notes in the ADR.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as workerModule from '../../relay/cloudflare/worker.mjs';
import { CLOSE, RELAY_RECOVERY, DURABLE_RECORD_KEY as RECORD_KEY, resumeVerifier } from '../../relay/room-core.mjs';

const { default: worker, RelayRoomObject } = workerModule;

const ROOM = 'AbCdEfGhIjKlMnOpQrStUv';
const GRACE = 1000;
const TOMBSTONE = 5000;
const recovery = { ...RELAY_RECOVERY, hostGraceMs: GRACE, tombstoneMs: TOMBSTONE };

function fakeStorage() {
  return {
    data: new Map(),
    alarm: null,
    writes: [],
    async get(key) {
      const v = this.data.get(key);
      return v === undefined ? undefined : structuredClone(v);
    },
    async put(key, value) {
      this.writes.push(structuredClone(value));
      this.data.set(key, structuredClone(value));
    },
    async delete(key) {
      return this.data.delete(key);
    },
    async setAlarm(t) {
      this.alarm = t;
    },
    async deleteAlarm() {
      this.alarm = null;
    },
  };
}

function fakeCtx(storage) {
  const ctx = {
    storage,
    ready: null,
    blockConcurrencyWhile(fn) {
      ctx.ready = fn();
      return ctx.ready;
    },
  };
  return ctx;
}

function fakeSocket() {
  const listeners = new Map();
  return {
    sent: [],
    closed: null,
    accept() {},
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    send(text) {
      if (this.closed) throw new Error('closed');
      this.sent.push(JSON.parse(text));
    },
    close(code, reason) {
      if (!this.closed) this.closed = { code, reason };
    },
    message(obj) {
      listeners.get('message')({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) });
    },
    // The client went away: the runtime delivers 'close'.
    drop() {
      if (!this.closed) this.closed = { code: 1006, reason: '' };
      listeners.get('close')();
    },
    types() {
      return this.sent.map((m) => m.type);
    },
  };
}

async function newObject(storage, clock) {
  const ctx = fakeCtx(storage);
  const obj = new RelayRoomObject(ctx, {}, { now: () => clock.t, recovery });
  await ctx.ready;
  return obj;
}

async function connect(obj, role, mode) {
  const socket = fakeSocket();
  obj.attach(socket, mode ? { roomId: ROOM, role, mode } : { roomId: ROOM, role });
  await obj.syncing;
  return socket;
}

async function say(obj, socket, msg) {
  socket.message(msg);
  await obj.syncing;
}

async function drop(obj, socket) {
  socket.drop();
  await obj.syncing;
}

describe('Cloudflare relay Durable Object: legacy rooms', () => {
  it('a legacy room stores nothing and sets no alarm; its host leaving ends it at once', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host');
    const peer = await connect(obj, 'peer');
    expect(host.sent).toEqual([
      { type: 'registered', version: 0 },
      { type: 'peer-joined', peerId: peer.sent[0].peerId },
    ]);
    expect(peer.sent[0]).toEqual({ type: 'welcome', peerId: peer.sent[0].peerId, version: 0 });
    await drop(obj, host);
    expect(peer.types()).toEqual(['welcome', 'host-left']);
    expect(peer.closed.code).toBe(CLOSE.HOST_LEFT);
    expect(storage.data.size).toBe(0);
    expect(storage.writes).toEqual([]);
    expect(storage.alarm).toBeNull();
  });
});

describe('Cloudflare relay Durable Object: recovery rooms', () => {
  it('stores the verifier, never the raw token', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const { resumeToken, graceMs } = host.sent[0];
    expect(graceMs).toBe(GRACE);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'active', verifier: resumeVerifier(resumeToken) });
    expect(JSON.stringify([...storage.data.values(), ...storage.writes])).not.toContain(resumeToken);
  });

  it('an unexpected host loss stores the grace deadline and arms the alarm for it', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const peer = await connect(obj, 'peer');
    clock.t = 1200;
    await drop(obj, host);
    expect(storage.data.get(RECORD_KEY)).toMatchObject({ phase: 'away', graceUntil: 1200 + GRACE });
    expect(storage.alarm).toBe(1200 + GRACE);
    expect(peer.sent.at(-1)).toEqual({ type: 'host-away', graceMs: GRACE });
    expect(peer.closed).toBeNull();
  });

  it('a valid resume rotates the stored verifier, clears the alarm and replays peers', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const tokenA = host.sent[0].resumeToken;
    await connect(obj, 'peer');
    await drop(obj, host);
    const h2 = await connect(obj, 'host', 'resume');
    await say(obj, h2, { type: 'resume', token: tokenA });
    const tokenB = h2.sent[0].resumeToken;
    expect(h2.types()).toEqual(['resumed', 'peer-joined']);
    expect(tokenB).not.toBe(tokenA);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'active', verifier: resumeVerifier(tokenB) });
    expect(storage.alarm).toBeNull();
    // The old token is refused.
    const h3 = await connect(obj, 'host', 'resume');
    await say(obj, h3, { type: 'resume', token: tokenA });
    expect(h3.closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('the alarm at the deadline ends the room: peers 4408, tombstone stored, next alarm at its end', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const peer = await connect(obj, 'peer');
    await drop(obj, host);
    clock.t = 1000 + GRACE;
    await obj.alarm();
    expect(peer.closed.code).toBe(CLOSE.HOST_EXPIRED);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'ended', endedUntil: 1000 + GRACE + TOMBSTONE });
    expect(storage.alarm).toBe(1000 + GRACE + TOMBSTONE);
  });

  it('a stale alarm after a successful resume does nothing', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const peer = await connect(obj, 'peer');
    await drop(obj, host);
    const h2 = await connect(obj, 'host', 'resume');
    await say(obj, h2, { type: 'resume', token: host.sent[0].resumeToken });
    clock.t = 1000 + GRACE + 1; // the old alarm is delivered anyway
    await obj.alarm();
    expect(peer.closed).toBeNull();
    expect(h2.closed).toBeNull();
    expect(storage.data.get(RECORD_KEY).phase).toBe('active');
    expect(storage.alarm).toBeNull();
  });

  it('an explicit end stores a tombstone at once (no grace) and refuses hosts, peers and resumes', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    const peer = await connect(obj, 'peer');
    await say(obj, host, { type: 'end' });
    expect(peer.closed.code).toBe(CLOSE.HOST_LEFT);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'ended', endedUntil: 1000 + TOMBSTONE });
    await drop(obj, host); // the stale close
    expect(storage.data.get(RECORD_KEY).phase).toBe('ended');
    expect((await connect(obj, 'host')).closed.code).toBe(CLOSE.HOST_EXISTS);
    expect((await connect(obj, 'peer')).closed.code).toBe(CLOSE.HOST_LEFT);
    const r = await connect(obj, 'host', 'resume');
    expect(r.closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('a tombstone expires: storage emptied, no alarm left', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const host = await connect(obj, 'host', 'recover');
    await say(obj, host, { type: 'end' });
    clock.t = 1000 + TOMBSTONE;
    await obj.alarm();
    expect(storage.data.size).toBe(0);
    expect(storage.alarm).toBeNull();
    expect((await connect(obj, 'host')).sent[0]).toEqual({ type: 'registered', version: 0 });
  });
});

describe('Cloudflare relay Durable Object: eviction (a new instance over the same storage)', () => {
  it('zero peers, the object is evicted, the host resumes within the grace: it works, with no replay', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    const peer = await connect(first, 'peer');
    await drop(first, peer);
    await drop(first, host);
    // Evicted: every in-memory thing is gone. The runtime constructs a new instance on the next request.
    clock.t += GRACE - 10;
    const second = await newObject(storage, clock);
    const h2 = await connect(second, 'host', 'resume');
    await say(second, h2, { type: 'resume', token: host.sent[0].resumeToken });
    expect(h2.types()).toEqual(['resumed']);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'active', verifier: resumeVerifier(h2.sent[0].resumeToken) });
  });

  it('evicted, then the alarm wakes a new instance at the deadline: grace expires and the token is refused', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    await drop(first, host);
    expect(storage.alarm).toBe(1000 + GRACE);
    clock.t = storage.alarm;
    const woken = await newObject(storage, clock);
    await woken.alarm();
    expect(storage.data.get(RECORD_KEY)).toMatchObject({ phase: 'ended' });
    const h2 = await connect(woken, 'host', 'resume');
    await say(woken, h2, { type: 'resume', token: host.sent[0].resumeToken });
    expect(h2.closed.code).toBe(CLOSE.RESUME_REFUSED);
    expect((await connect(woken, 'host')).closed.code).toBe(CLOSE.HOST_EXISTS); // no hijack
  });

  it('a new instance constructed after the deadline (alarm late) expires the room before any request', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    await drop(first, host);
    clock.t = 1000 + GRACE + 50;
    const second = await newObject(storage, clock);
    expect(storage.data.get(RECORD_KEY)).toEqual({ v: 1, phase: 'ended', endedUntil: 1000 + GRACE + TOMBSTONE });
    const h2 = await connect(second, 'host', 'resume');
    await say(second, h2, { type: 'resume', token: host.sent[0].resumeToken });
    expect(h2.closed.code).toBe(CLOSE.RESUME_REFUSED);
  });

  it('restarted while the recovery host was connected (record "active"): the restore starts a grace and the host can resume', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    // The runtime restarts: no close event ever reaches `first`.
    clock.t = 3000;
    const second = await newObject(storage, clock);
    expect(storage.data.get(RECORD_KEY)).toMatchObject({ phase: 'away', graceUntil: 3000 + GRACE });
    expect(storage.alarm).toBe(3000 + GRACE);
    const h2 = await connect(second, 'host', 'resume');
    await say(second, h2, { type: 'resume', token: host.sent[0].resumeToken });
    expect(h2.types()).toEqual(['resumed']);
  });

  it('a tombstone survives eviction', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    await say(first, host, { type: 'end' });
    clock.t += TOMBSTONE - 1;
    const second = await newObject(storage, clock);
    expect((await connect(second, 'host')).closed.code).toBe(CLOSE.HOST_EXISTS);
    expect((await connect(second, 'peer')).closed.code).toBe(CLOSE.HOST_LEFT);
  });

  it('never resurrects sockets: peers that existed before eviction are not replayed', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const first = await newObject(storage, clock);
    const host = await connect(first, 'host', 'recover');
    await connect(first, 'peer'); // its socket dies with the old instance
    await drop(first, host);
    const second = await newObject(storage, clock);
    const h2 = await connect(second, 'host', 'resume');
    await say(second, h2, { type: 'resume', token: host.sent[0].resumeToken });
    expect(h2.types()).toEqual(['resumed']);
  });
});

describe('Cloudflare relay Worker entry', () => {
  // workerd refuses to load an entrypoint module that exports anything but handlers and Durable
  // Object classes ("Incorrect type for map entry"): found by running 7B under `wrangler dev`.
  it('the entrypoint exports only the fetch handler and the Durable Object class', () => {
    expect(Object.keys(workerModule).sort()).toEqual(['RelayRoomObject', 'default']);
    expect(typeof workerModule.default.fetch).toBe('function');
    expect(typeof workerModule.RelayRoomObject).toBe('function');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('routes a recovery upgrade to the room object, which accepts it (fetch -> attach)', async () => {
    const storage = fakeStorage();
    const clock = { t: 1000 };
    const obj = await newObject(storage, clock);
    const server = fakeSocket();
    vi.stubGlobal(
      'WebSocketPair',
      class {
        constructor() {
          return { 0: { client: true }, 1: server };
        }
      }
    );
    vi.stubGlobal(
      'Response',
      class {
        constructor(body, init = {}) {
          this.status = init.status;
          this.webSocket = init.webSocket;
        }
      }
    );
    const res = await obj.fetch(new Request(`https://relay.test/rooms/${ROOM}?role=host&recover=1`));
    await obj.syncing;
    expect(res.status).toBe(101);
    expect(server.sent[0]).toMatchObject({ type: 'registered', graceMs: GRACE });
  });

  it('the Worker refuses a malformed mode before reaching a room', async () => {
    const res = await worker.fetch(new Request(`https://relay.test/rooms/${ROOM}?role=peer&recover=1`, { headers: { Upgrade: 'websocket' } }), {});
    expect(res.status).toBe(404);
  });
});
