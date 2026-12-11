// @vitest-environment node
//
// Milestone 8: the test TURN server (tests/helpers/live-share-turn-server.js) behaves like a real TURN
// server where the browser specs depend on it. node-turn 0.0.6 had three defects that made every
// relayed browser link die about 40 s after it was set up (and so invalidated TURN measurements):
//   1. its ChannelBind success response carried no MESSAGE-INTEGRITY, so Chrome ignored it and gave
//      up on the connection when the ChannelBind transaction timed out;
//   2. it never relayed ChannelData sent by the client;
//   3. a Refresh that kept the allocation computed a NaN lifetime and deleted the allocation.
// A minimal TURN client (RFC 8656, long-term credentials) drives a real instance on its own ports.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { createTestTurnServer } from '../helpers/live-share-turn-server.js';

const PORT = 3579;
const USER = 'turn-test-user';
const PASS = 'turn-test-pass';
const REALM = 'live-share-test';
const COOKIE = 0x2112a442;
const A = { USERNAME: 0x0006, MI: 0x0008, ERROR: 0x0009, CHANNEL: 0x000c, LIFETIME: 0x000d, PEER: 0x0012, DATA: 0x0013, REALM: 0x0014, NONCE: 0x0015, RELAYED: 0x0016, TRANSPORT: 0x0019 };
const M = { ALLOCATE: 0x003, REFRESH: 0x004, PERMISSION: 0x008, CHANNEL_BIND: 0x009 };
const CLASS = { req: 0, ok: 2, err: 3 };
const KEY = crypto.createHash('md5').update(`${USER}:${REALM}:${PASS}`).digest();

const typeOf = (method, cls) => ((method & 0xf80) << 2) | ((method & 0x70) << 1) | (method & 0xf) | ((cls & 2) << 7) | ((cls & 1) << 4);
const pad4 = (n) => (n + 3) & ~3;

function attr(type, value) {
  const b = Buffer.alloc(4 + pad4(value.length));
  b.writeUInt16BE(type, 0);
  b.writeUInt16BE(value.length, 2);
  value.copy(b, 4);
  return b;
}
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
};
function xorAddress({ address, port }) {
  const b = Buffer.alloc(8);
  b.writeUInt8(0x01, 1);
  b.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  const ip = address.split('.').reduce((n, o) => (n << 8) | Number(o), 0) >>> 0;
  b.writeUInt32BE((ip ^ COOKIE) >>> 0, 4);
  return b;
}
function readXorAddress(v) {
  const port = v.readUInt16BE(2) ^ (COOKIE >>> 16);
  const ip = (v.readUInt32BE(4) ^ COOKIE) >>> 0;
  return { address: [24, 16, 8, 0].map((s) => (ip >>> s) & 255).join('.'), port };
}

// Build a request; with auth, add USERNAME, REALM, NONCE and MESSAGE-INTEGRITY.
function request(method, attrs, auth) {
  const tx = crypto.randomBytes(12);
  const body = [...attrs];
  if (auth) body.push(attr(A.USERNAME, Buffer.from(USER)), attr(A.REALM, Buffer.from(REALM)), attr(A.NONCE, auth.nonce));
  let payload = Buffer.concat(body);
  const header = Buffer.alloc(20);
  header.writeUInt16BE(typeOf(method, CLASS.req), 0);
  header.writeUInt32BE(COOKIE, 4);
  tx.copy(header, 8);
  if (auth) {
    header.writeUInt16BE(payload.length + 24, 2);
    const mac = crypto.createHmac('sha1', KEY).update(Buffer.concat([header, payload])).digest();
    payload = Buffer.concat([payload, attr(A.MI, mac)]);
  }
  header.writeUInt16BE(payload.length, 2);
  return { tx, buf: Buffer.concat([header, payload]) };
}

function parse(buf) {
  const type = buf.readUInt16BE(0);
  const cls = ((type >> 7) & 2) | ((type >> 4) & 1);
  const attrs = new Map();
  let miOffset = -1;
  for (let o = 20; o + 4 <= 20 + buf.readUInt16BE(2); ) {
    const t = buf.readUInt16BE(o);
    const len = buf.readUInt16BE(o + 2);
    if (t === A.MI) miOffset = o;
    attrs.set(t, buf.subarray(o + 4, o + 4 + len));
    o += 4 + pad4(len);
  }
  return { cls, tx: buf.subarray(8, 20), attrs, miOffset, buf };
}

// RFC 8489 section 14.5: the HMAC covers the message up to MESSAGE-INTEGRITY, with the length field
// counting through it.
function integrityValid(r) {
  if (r.miOffset < 0) return false;
  const head = Buffer.from(r.buf.subarray(0, r.miOffset));
  head.writeUInt16BE(r.miOffset - 20 + 24, 2);
  const mac = crypto.createHmac('sha1', KEY).update(head).digest();
  return mac.equals(r.attrs.get(A.MI));
}

function channelData(channel, data) {
  const b = Buffer.alloc(4 + pad4(data.length));
  b.writeUInt16BE(channel, 0);
  b.writeUInt16BE(data.length, 2);
  data.copy(b, 4);
  return b;
}

async function udp() {
  const s = dgram.createSocket('udp4');
  const inbox = [];
  const waiters = [];
  s.on('message', (msg, rinfo) => {
    const w = waiters.findIndex((x) => x.match(msg, rinfo));
    if (w >= 0) waiters.splice(w, 1)[0].resolve({ msg, rinfo });
    else inbox.push({ msg, rinfo });
  });
  await new Promise((r) => s.bind(0, '127.0.0.1', r));
  const next = (match, ms = 2000) => {
    const i = inbox.findIndex((x) => match(x.msg, x.rinfo));
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { match, resolve };
      waiters.push(w);
      setTimeout(() => {
        const k = waiters.indexOf(w);
        if (k >= 0) {
          waiters.splice(k, 1);
          reject(new Error('timed out'));
        }
      }, ms);
    });
  };
  return { s, next, address: () => s.address() };
}

let server;
let client;
let peer;
let auth;

async function call(method, attrs) {
  const { tx, buf } = request(method, attrs, auth);
  client.s.send(buf, PORT, '127.0.0.1');
  const { msg } = await client.next((m) => m.length >= 20 && m[0] < 0x40 && m.subarray(8, 20).equals(tx));
  return parse(msg);
}

beforeAll(async () => {
  server = createTestTurnServer({ username: USER, credential: PASS, port: PORT, minPort: 49300, maxPort: 49340 });
  client = await udp();
  peer = await udp();
});
afterAll(async () => {
  client?.s.close();
  peer?.s.close();
  server?.stop();
});

describe('the test TURN server (node-turn with its defects corrected)', () => {
  let relayed;
  const CH = 0x4000;
  const roundTrip = async (label) => {
    // Client -> peer as ChannelData (defect 2), then peer -> client, which comes back as ChannelData.
    client.s.send(channelData(CH, Buffer.from(`up ${label}`)), PORT, '127.0.0.1');
    const up = await peer.next((m) => m.toString() === `up ${label}`);
    expect(up.rinfo.port).toBe(relayed.port);
    peer.s.send(Buffer.from(`down ${label}`), relayed.port, relayed.address);
    const down = await client.next((m) => m.length >= 4 && m.readUInt16BE(0) === CH);
    expect(down.msg.subarray(4, 4 + down.msg.readUInt16BE(2)).toString()).toBe(`down ${label}`);
  };

  it('allocates with long-term credentials', async () => {
    const first = await call(M.ALLOCATE, [attr(A.TRANSPORT, u32(17 << 24))]);
    expect(first.cls).toBe(CLASS.err);
    expect(first.attrs.get(A.ERROR).readUInt8(2) * 100 + first.attrs.get(A.ERROR).readUInt8(3)).toBe(401);
    auth = { nonce: first.attrs.get(A.NONCE) };
    const ok = await call(M.ALLOCATE, [attr(A.TRANSPORT, u32(17 << 24))]);
    expect(ok.cls).toBe(CLASS.ok);
    expect(integrityValid(ok)).toBe(true);
    relayed = readXorAddress(ok.attrs.get(A.RELAYED));
    expect(ok.attrs.get(A.LIFETIME).readUInt32BE(0)).toBe(600);
  });

  it('ChannelBind succeeds with a valid MESSAGE-INTEGRITY (defect 1), so a browser accepts the answer', async () => {
    const r = await call(M.CHANNEL_BIND, [attr(A.CHANNEL, u32(CH << 16)), attr(A.PEER, xorAddress(peer.address()))]);
    expect(r.cls).toBe(CLASS.ok);
    expect(r.attrs.has(A.MI)).toBe(true);
    expect(integrityValid(r)).toBe(true);
  });

  it('relays ChannelData in both directions (defect 2)', async () => {
    await roundTrip('bound');
  });

  it('Refresh keeps the allocation (defect 3): with and without a requested lifetime', async () => {
    const withLifetime = await call(M.REFRESH, [attr(A.LIFETIME, u32(600))]);
    expect(withLifetime.cls).toBe(CLASS.ok);
    expect(integrityValid(withLifetime)).toBe(true);
    expect(withLifetime.attrs.get(A.LIFETIME).readUInt32BE(0)).toBe(600);
    // node-turn deleted the allocation on a timer of NaN ms (at once): give any such timer time to fire.
    await new Promise((r) => setTimeout(r, 50));
    expect(Object.keys(server.allocations)).toHaveLength(1);
    await roundTrip('after refresh');
    const noLifetime = await call(M.REFRESH, []);
    expect(noLifetime.cls).toBe(CLASS.ok);
    expect(noLifetime.attrs.get(A.LIFETIME).readUInt32BE(0)).toBe(600);
    await new Promise((r) => setTimeout(r, 50));
    await roundTrip('after default refresh');
    // The allocation's expiry moved forward to about ten minutes from now.
    const [allocation] = Object.values(server.allocations);
    expect(allocation.timeToExpiry - Date.now()).toBeGreaterThan(590000);
  });

  it('Refresh with lifetime 0 releases the allocation (unchanged behaviour)', async () => {
    const r = await call(M.REFRESH, [attr(A.LIFETIME, u32(0))]);
    expect(r.cls).toBe(CLASS.ok);
    expect(Object.keys(server.allocations)).toHaveLength(0);
  });
});
