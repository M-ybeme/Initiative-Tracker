/**
 * Live Share Milestone 6: player map pings.
 *   - protocol v1 map-ping, both directions (protocol-v1.js);
 *   - the ping limiter (admission-throttle.js createAttemptLimiter with PING_LIMIT);
 *   - the session host's handling (session-players.js) with the real admission model, gate and
 *     senders, and fake links that record every send;
 *   - the player's ping layer (ping-layer.js).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { parsePlayerMessage, parseHostMessage, encodeMapPing, PING_SURFACES } from '../../js/modules/live-share/protocol-v1.js';
import { MAX_CHANNEL_MESSAGE_BYTES } from '../../js/modules/live-share/protocol.js';
import { MAX_COORD } from '../../js/modules/live-share/battlemap-snapshot.js';
import { createAttemptLimiter } from '../../js/modules/live-share/admission-throttle.js';
import { createSessionPlayers, PING_LIMIT, INBOUND_LIMIT, CLOSE_GRACE_MS } from '../../js/modules/live-share/session-players.js';
import { createAdmissionModel } from '../../js/modules/live-share/admission.js';
import { computeViewBox } from '../../js/modules/live-share/battlemap-view.js';
import { createPingLayer, PING_LIFETIME_MS, MAX_PINGS } from '../../js/modules/live-share/ping-layer.js';

const raw = (fields) => JSON.stringify({ v: 1, ...fields });
const ping = (x, y, extra = {}) => ({ v: 1, type: 'map-ping', surface: 'battle-map', x, y, ...extra });

// ---- Protocol ------------------------------------------------------------------------------------

describe('protocol v1: map-ping from a player', () => {
  it('accepts exactly { surface, x, y } and returns a fresh copy', async () => {
    expect(PING_SURFACES).toEqual(['battle-map']);
    expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: 120.5, y: -3 }))).toEqual({ ok: true, message: { type: 'map-ping', surface: 'battle-map', x: 120.5, y: -3 } });
    expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: MAX_COORD, y: -MAX_COORD })).ok).toBe(true);
  });

  it('refuses missing fields, extra fields and anything that claims an identity, a time or a target', async () => {
    for (const fields of [{ surface: 'battle-map', x: 1 }, { surface: 'battle-map', y: 1 }, { x: 1, y: 1 }, {}]) {
      expect(parsePlayerMessage(raw({ type: 'map-ping', ...fields }))).toMatchObject({ ok: false, error: 'missing field' });
    }
    for (const extra of [{ seat: { id: 's1', name: 'DM' } }, { seatId: 's1' }, { name: 'DM' }, { peerId: 'p2' }, { id: 7 }, { color: '#ff0000' }, { t: 1 }, { to: ['p2'] }, { tokenId: 't1' }, { text: 'hi' }]) {
      expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: 1, y: 1, ...extra }))).toMatchObject({ ok: false, error: 'unexpected field' });
    }
  });

  it('refuses coordinates that are not finite numbers in the map coordinate range', async () => {
    for (const bad of ['1', null, true, [], [1], {}, { x: 1 }, MAX_COORD + 1, -MAX_COORD - 1, 1e300, Number.MAX_VALUE]) {
      expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: bad, y: 1 }))).toMatchObject({ ok: false, error: 'bad ping point' });
      expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: 1, y: bad }))).toMatchObject({ ok: false, error: 'bad ping point' });
    }
    // JSON has no NaN or Infinity, and JSON.stringify writes them as null; an overflowing literal parses as Infinity.
    expect(parsePlayerMessage(raw({ type: 'map-ping', surface: 'battle-map', x: NaN, y: Infinity })).ok).toBe(false);
    for (const literal of ['1e999', '-1e999']) {
      expect(parsePlayerMessage(`{"v":1,"type":"map-ping","surface":"battle-map","x":${literal},"y":1}`)).toMatchObject({ ok: false, error: 'bad ping point' });
    }
    expect(parsePlayerMessage('{"v":1,"type":"map-ping","surface":"battle-map","x":NaN,"y":1}')).toMatchObject({ ok: false, error: 'malformed JSON' });
  });

  it('refuses other surfaces, and oversized messages through the channel limit', async () => {
    for (const surface of ['initiative', 'Battle-Map', 'battle-map ', '', null, 1, ['battle-map']]) {
      expect(parsePlayerMessage(raw({ type: 'map-ping', surface, x: 1, y: 1 }))).toMatchObject({ ok: false, error: 'bad ping surface' });
    }
    const big = `{"v":1,"type":"map-ping","surface":"battle-map","x":1,"y":1${' '.repeat(MAX_CHANNEL_MESSAGE_BYTES)}}`;
    expect(parsePlayerMessage(big)).toEqual({ ok: false, error: 'message too large' });
    // A host's map-ping is not player input.
    expect(parsePlayerMessage(encodeMapPing({ surface: 'battle-map', id: 1, x: 1, y: 1, seat: { id: 's1', name: 'A' } }).text)).toMatchObject({ ok: false });
  });
});

describe('protocol v1: map-ping from the host', () => {
  const accepted = { surface: 'battle-map', id: 3, x: 10, y: 20.25, seat: { id: 's1', name: 'Aria' } };

  it('encodes exactly the accepted event, which the player reads back unchanged', async () => {
    const encoded = encodeMapPing({ ...accepted, seat: { ...accepted.seat, state: 'claimed', peerId: 'p1' } });
    expect(JSON.parse(encoded.text)).toEqual({ v: 1, type: 'map-ping', ...accepted }); // the seat's other fields never go
    expect(parseHostMessage(encoded.text)).toEqual({ ok: true, message: { type: 'map-ping', ...accepted } });
  });

  it('refuses a malformed event', async () => {
    const bad = [
      { ...accepted, id: 0 },
      { ...accepted, id: 1.5 },
      { ...accepted, id: '3' },
      { ...accepted, x: MAX_COORD * 2 },
      { ...accepted, y: '1' },
      { ...accepted, surface: 'initiative' },
      { ...accepted, seat: { id: 's1', name: 'Aria', peerId: 'p1' } },
      { ...accepted, seat: { id: 's1', name: '' } },
      { ...accepted, seat: { id: 's1', name: 'x'.repeat(41) } },
      { ...accepted, seat: 'Aria' },
      { ...accepted, extra: 1 },
    ];
    for (const fields of bad) expect(parseHostMessage(raw({ type: 'map-ping', ...fields })).ok).toBe(false);
    const { seat, ...noSeat } = accepted;
    expect(parseHostMessage(raw({ type: 'map-ping', ...noSeat }))).toMatchObject({ ok: false, error: 'missing field' });
    expect(seat).toBeTruthy();
  });
});

// ---- The ping limiter ------------------------------------------------------------------------------

describe('ping limiter (PING_LIMIT)', () => {
  let t;
  let limiter;
  const tryPing = (key) => {
    if (!limiter.allowed(key)) return false;
    limiter.record(key);
    return true;
  };
  beforeEach(() => {
    t = 1000;
    limiter = createAttemptLimiter({ ...PING_LIMIT, maxKeys: 16, now: () => t });
  });

  it('is a human-speed limit, tighter than the general inbound one', async () => {
    expect(PING_LIMIT).toEqual({ limit: 4, windowMs: 4000 });
    expect(PING_LIMIT.limit / PING_LIMIT.windowMs).toBeLessThan(INBOUND_LIMIT.limit / INBOUND_LIMIT.windowMs);
  });

  it('allows a normal sequence, refuses a burst beyond the limit, and recovers after the window', async () => {
    expect([1, 2, 3, 4].map(() => tryPing('p1'))).toEqual([true, true, true, true]);
    expect(tryPing('p1')).toBe(false);
    t += PING_LIMIT.windowMs - 1;
    expect(tryPing('p1')).toBe(false);
    t += 1;
    expect(tryPing('p1')).toBe(true);
  });

  it('keeps players apart: one player at the limit leaves the others alone', async () => {
    for (let i = 0; i < 10; i++) tryPing('p1');
    expect(tryPing('p2')).toBe(true);
    expect(tryPing('p3')).toBe(true);
    expect(tryPing('p1')).toBe(false);
  });

  it('keeps bounded state, forgets one player on its own, and treats a clock that went back as a new window', async () => {
    for (let i = 0; i < 40; i++) tryPing(`peer-${i}`);
    expect(limiter.size).toBe(16);
    for (let i = 0; i < 4; i++) tryPing('p1');
    for (let i = 0; i < 4; i++) tryPing('p2');
    limiter.clear('p1');
    expect(tryPing('p1')).toBe(true);
    expect(tryPing('p2')).toBe(false); // only p1 was forgotten
    t -= 60000; // backwards
    expect(tryPing('p2')).toBe(true);
    limiter.clear();
    expect(limiter.size).toBe(0);
  });
});

// ---- The session host ------------------------------------------------------------------------------

function fakeLink() {
  const listeners = new Map();
  return {
    sent: [],
    closed: false,
    send(data) {
      if (this.closed) return false;
      this.sent.push(typeof data === 'string' ? JSON.parse(data) : { chunk: true });
      return true;
    },
    bufferedAmount: () => 0,
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    off(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    close() {
      this.closed = true;
    },
    receive(msg) {
      const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
      for (const fn of listeners.get('message') || []) fn({ data });
    },
    pings() {
      return this.sent.filter((m) => m.type === 'map-ping');
    },
  };
}

function fakeTimers() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      timers.set(++seq, { at: t + ms, fn });
      return seq;
    },
    clearTimer: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
    get pending() {
      return timers.size;
    },
  };
}

// A committed Battle Map snapshot as the host store holds it: an 800 x 600 map at the origin, 50 px cells.
const mapSnapshot = () => ({
  schema: 'dmtoolbox.battlemap.player-safe',
  version: 4,
  revision: 3,
  map: { width: 800, height: 600 },
  mapTransform: { scale: 1, x: 0, y: 0 },
  background: null,
  grid: { size: 50, unitsPerCell: 5, offsetX: 0, offsetY: 0, show: true, color: '#6aa5ff', alpha: 0.35 },
  tokens: [{ id: 't1', name: 'Hero', x: 100, y: 100, w: 50, h: 50, rot: 0, conditions: [], assetId: null, presetId: null, aura: null, visionCone: null }],
  measurements: [],
});

let time;
let snapshot;
let players;
let changes;
let dmPings; // 2.4.1: what the session players handed the page for the DM's Battle Map
function setup({ onPing = (p) => dmPings.push(p) } = {}) {
  time = fakeTimers();
  snapshot = mapSnapshot();
  changes = 0;
  dmPings = [];
  players = createSessionPlayers({
    getSnapshot: () => snapshot,
    getAsset: () => null,
    hasAsset: () => false,
    onChange: () => (changes += 1),
    onPing,
    admission: createAdmissionModel({ now: time.now, passwordIterations: 10000 }),
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
    now: time.now,
    snapshotOptions: { now: time.now },
  });
}
function connect(id) {
  const link = fakeLink();
  expect(players.attach(id, link)).toBe(true);
  return link;
}
async function joined(id, name) {
  const seatId = players.createSeat(name);
  const link = connect(id);
  link.receive({ v: 1, type: 'join-request', seatId });
  await players.idle();
  expect(players.peerState(id)).toBe('admitted');
  return { link, seatId };
}
const pingStats = () => players.diagnostics().pings;

describe('session host: map pings', () => {
  let A;
  let B;
  let C;
  let waiting;
  beforeEach(async () => {
    setup();
    A = await joined('p1', 'Aria');
    B = await joined('p2', 'Bram');
    C = await joined('p3', 'Cyd');
    players.createSeat('Dara');
    waiting = connect('p4'); // connected, not joined
  });

  it("an admitted player's ping goes, as the host's event, to every admitted player (the sender too), never a waiting one", async () => {
    const before = changes;
    A.link.receive(ping(400, 300));
    const event = { v: 1, type: 'map-ping', surface: 'battle-map', id: 1, x: 400, y: 300, seat: { id: A.seatId, name: 'Aria' } };
    for (const { link } of [A, B, C]) expect(link.pings()).toEqual([event]);
    expect(waiting.pings()).toEqual([]);
    expect(waiting.sent.map((m) => m.type)).toEqual(['admission-state']);
    expect(pingStats()).toEqual({ accepted: 1, limited: 0, refused: 0 });
    expect(players.diagnostics()).toMatchObject({ sendsBlocked: 0, protocolErrors: 0, messagesRefused: 0 });
    expect(changes).toBe(before); // not news to the DM's page

    B.link.receive(ping(-10.5, 640));
    for (const { link } of [A, B, C]) expect(link.pings().at(-1)).toEqual({ ...event, id: 2, x: -10.5, y: 640, seat: { id: B.seatId, name: 'Bram' } });
    expect(waiting.pings()).toEqual([]);
  });

  it('the seat shown is the one the host says this peer holds, renamed seats included', async () => {
    players.renameSeat(A.seatId, 'Aria the Bold');
    A.link.receive(ping(1, 1));
    expect(C.link.pings()[0].seat).toEqual({ id: A.seatId, name: 'Aria the Bold' });
  });

  it('a waiting (unadmitted) peer cannot ping: refused by the gate, nobody is sent anything', async () => {
    waiting.receive(ping(400, 300));
    for (const link of [A.link, B.link, C.link, waiting]) expect(link.pings()).toEqual([]);
    expect(players.diagnostics()).toMatchObject({ messagesRefused: 1, lastRefused: 'map-ping while unadmitted', sendsBlocked: 0 });
    expect(pingStats()).toEqual({ accepted: 0, limited: 0, refused: 0 });
  });

  it('malformed, forged and out-of-range pings are protocol errors: no broadcast, and the session goes on', async () => {
    const junk = [
      { v: 1, type: 'map-ping', surface: 'battle-map', x: '400', y: 300 },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 400 },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 400, y: 300, seat: { id: B.seatId, name: 'Bram' } },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 400, y: 300, id: 99 },
      { v: 1, type: 'map-ping', surface: 'initiative', x: 400, y: 300 },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 1e12, y: 300 },
      '{"v":1,"type":"map-ping","surface":"battle-map","x":1e999,"y":1}',
      { v: 0, type: 'map-ping', surface: 'battle-map', x: 1, y: 1 },
    ];
    for (const msg of junk) A.link.receive(msg);
    for (const link of [A.link, B.link, C.link, waiting]) expect(link.pings()).toEqual([]);
    expect(players.diagnostics()).toMatchObject({ protocolErrors: junk.length, admitted: 3 });
    expect(players.diagnostics().lastProtocolError).not.toMatch(/Bram|1e12|99/);
    // Still connected and able to ping normally.
    expect(A.link.closed).toBe(false);
    A.link.receive(ping(400, 300));
    expect(B.link.pings()).toHaveLength(1);
  });

  it('a ping off the shared map, or with no map shared, is refused without an answer', async () => {
    const box = computeViewBox(snapshot); // { x: -50, y: -50, w: 900, h: 700 }
    expect(box).toEqual({ x: -50, y: -50, w: 900, h: 700 });
    A.link.receive(ping(box.x - 1, 0));
    A.link.receive(ping(0, box.y + box.h + 0.01));
    expect(pingStats()).toMatchObject({ accepted: 0, refused: 2 });
    A.link.receive(ping(box.x, box.y + box.h)); // the edges are on it
    expect(pingStats()).toMatchObject({ accepted: 1 });
    snapshot = null;
    B.link.receive(ping(400, 300));
    expect(pingStats()).toMatchObject({ accepted: 1, refused: 3 });
    for (const link of [A.link, B.link, C.link]) expect(link.pings()).toHaveLength(1);
  });

  it("rate limit: one player's flood is cut to the limit; nobody else is limited; it recovers; nothing is closed", async () => {
    for (let i = 0; i < 12; i++) A.link.receive(ping(100 + i, 100));
    expect(B.link.pings()).toHaveLength(PING_LIMIT.limit);
    expect(pingStats()).toEqual({ accepted: 4, limited: 8, refused: 0 });
    expect(players.diagnostics().messagesDropped).toBe(0); // the general inbound limit was not reached: this is the ping limit
    B.link.receive(ping(200, 200));
    C.link.receive(ping(300, 300));
    expect(A.link.pings().map((m) => m.seat.name)).toEqual(['Aria', 'Aria', 'Aria', 'Aria', 'Bram', 'Cyd']);
    time.advance(PING_LIMIT.windowMs);
    A.link.receive(ping(500, 500));
    expect(C.link.pings().at(-1)).toMatchObject({ x: 500, seat: { name: 'Aria' } });
    for (const link of [A.link, B.link, C.link, waiting]) expect(link.closed).toBe(false);
    expect(players.counts()).toMatchObject({ admitted: 3, waiting: 1, closing: 0 });
  });

  it('the general inbound limit still applies on top: a flood past it is dropped unread', async () => {
    // A's join-request was the first message of its window.
    for (let i = 0; i < INBOUND_LIMIT.limit + 20; i++) A.link.receive(ping(1, 1));
    expect(players.diagnostics().messagesDropped).toBe(21);
    expect(pingStats()).toEqual({ accepted: 4, limited: INBOUND_LIMIT.limit - 1 - 4, refused: 0 });
    B.link.receive(ping(2, 2));
    expect(C.link.pings().at(-1).seat.name).toBe('Bram');
  });

  for (const [how, remove] of [
    ['kicked', () => players.kickSeat(A.seatId)],
    ['reset', () => players.resetSeat(A.seatId)],
    ['disabled', () => players.disableSeat(A.seatId)],
    ['left', () => A.link.receive({ v: 1, type: 'leave' })],
  ]) {
    it(`a ${how} player's pings go nowhere, at once and after its link is gone`, async () => {
      remove();
      expect(players.peerState('p1')).toBe('unadmitted');
      A.link.receive(ping(400, 300));
      time.advance(CLOSE_GRACE_MS);
      expect(A.link.closed).toBe(true);
      A.link.receive(ping(400, 300)); // a stale link sending anyway
      players.detach('p1');
      A.link.receive(ping(400, 300));
      for (const link of [A.link, B.link, C.link, waiting]) expect(link.pings()).toEqual([]);
      expect(pingStats().accepted).toBe(0);
      // The others are unaffected.
      B.link.receive(ping(400, 300));
      expect(C.link.pings()).toHaveLength(1);
      expect(A.link.pings()).toEqual([]);
    });
  }

  it('room lock and password affect new joins only: joined players keep pinging; a waiting one still cannot', async () => {
    players.setLocked(true);
    await players.setPassword('hunter2');
    A.link.receive(ping(10, 10));
    expect(B.link.pings()).toHaveLength(1);
    const dara = players.seats().find((s) => s.name === 'Dara').id;
    waiting.receive({ v: 1, type: 'join-request', seatId: dara, password: 'hunter2' });
    await players.idle();
    expect(waiting.sent.find((m) => m.type === 'join-result')).toMatchObject({ accepted: false, reason: 'room-locked' });
    waiting.receive(ping(10, 10));
    expect(B.link.pings()).toHaveLength(1);
    expect(waiting.pings()).toEqual([]);
    await players.setPassword(null);
    players.setLocked(false);
    C.link.receive(ping(20, 20));
    expect(A.link.pings()).toHaveLength(2);
    expect(JSON.stringify(A.link.pings())).not.toContain('hunter2');
  });

  it('a ping is an event, not state: no publication change, no snapshot sent, nothing for a late joiner', async () => {
    const published = structuredClone(snapshot);
    const sends = players.diagnostics().snapshots;
    for (let i = 0; i < 3; i++) A.link.receive(ping(50 * i, 50));
    expect(snapshot).toEqual(published);
    expect(players.diagnostics().snapshots).toEqual(sends);
    for (const { link } of [A, B, C]) expect(link.sent.filter((m) => m.type === 'surface-snapshot')).toHaveLength(1); // the one at join
    // A late joiner gets the map and no ping.
    const dara = players.seats().find((s) => s.name === 'Dara').id;
    waiting.receive({ v: 1, type: 'join-request', seatId: dara });
    await players.idle();
    expect(waiting.sent.map((m) => m.type)).toEqual(['admission-state', 'join-result', 'session-state', 'surface-snapshot']);
    // Its own later pings and others' reach it like everyone else's.
    B.link.receive(ping(5, 5));
    expect(waiting.pings()).toEqual([expect.objectContaining({ id: 4, seat: { id: B.seatId, name: 'Bram' } })]);
  });

  it('after the session ends, nothing pings', async () => {
    players.end();
    A.link.receive(ping(1, 1));
    for (const link of [A.link, B.link, C.link, waiting]) expect(link.pings()).toEqual([]);
    expect(pingStats().accepted).toBe(0);
  });

  it('diagnostics hold counts only: no point, seat or payload', async () => {
    A.link.receive(ping(123.25, 456.75));
    for (let i = 0; i < 6; i++) B.link.receive(ping(1, 1));
    const diag = JSON.stringify(players.diagnostics());
    expect(diag).not.toMatch(/123\.25|456\.75|Aria|Bram/);
    expect(players.diagnostics().pings).toEqual({ accepted: 5, limited: 2, refused: 0 });
  });
});

// ---- 2.4.1: accepted pings for the DM's Battle Map ---------------------------------------------------

describe("session host: accepted pings for the DM's Battle Map (2.4.1)", () => {
  let A;
  let B;
  let waiting;
  beforeEach(async () => {
    setup();
    A = await joined('p1', 'Aria');
    B = await joined('p2', 'Bram');
    players.createSeat('Dara');
    waiting = connect('p4');
  });
  const strip = ({ id, x, y, seat }) => ({ id, x, y, seat });

  it('each accepted ping is handed over once, exactly as players get it, with the seat from the model', async () => {
    A.link.receive(ping(400, 300));
    players.renameSeat(B.seatId, 'Bram the Tall');
    B.link.receive(ping(-10.5, 640));
    expect(dmPings).toEqual([
      { surface: 'battle-map', id: 1, x: 400, y: 300, seat: { id: A.seatId, name: 'Aria' } },
      { surface: 'battle-map', id: 2, x: -10.5, y: 640, seat: { id: B.seatId, name: 'Bram the Tall' } },
    ]);
    expect(dmPings.map(strip)).toEqual(B.link.pings().map(strip));
  });

  it('refused, limited, waiting, removed, stale and after-the-end pings are never handed over', async () => {
    A.link.receive(ping(5000, 5000)); // off the map
    waiting.receive(ping(400, 300)); // not joined
    for (let i = 0; i < 10; i++) B.link.receive(ping(100 + i, 100)); // 4 accepted, 6 limited
    expect(dmPings.map((p) => p.seat.name)).toEqual(['Bram', 'Bram', 'Bram', 'Bram']);
    players.kickSeat(A.seatId);
    A.link.receive(ping(400, 300)); // kicked, link still open for its session-ended
    time.advance(CLOSE_GRACE_MS);
    A.link.receive(ping(400, 300)); // a stale link sending anyway
    snapshot = null;
    time.advance(PING_LIMIT.windowMs);
    B.link.receive(ping(400, 300)); // no map shared
    players.end();
    B.link.receive(ping(400, 300));
    expect(dmPings).toHaveLength(4);
    expect(players.diagnostics().pings.accepted).toBe(dmPings.length);
  });

  it('a transport replaced by a seat reclaim (7A.1) never pings the DM; the new one does, as the same seat', async () => {
    const credential = A.link.sent.find((m) => m.type === 'join-result').credential;
    const fresh = connect('p5');
    fresh.receive({ v: 1, type: 'rejoin-request', seatId: A.seatId, credential });
    await players.idle();
    expect(players.peerState('p5')).toBe('admitted');
    expect(players.diagnostics().replaced).toBe(1);
    A.link.receive(ping(400, 300)); // the old, replaced transport sending anyway
    expect(dmPings).toEqual([]);
    expect(B.link.pings()).toEqual([]);
    fresh.receive(ping(410, 310));
    expect(dmPings.map(strip)).toEqual([{ id: 1, x: 410, y: 310, seat: { id: A.seatId, name: 'Aria' } }]);
  });

  it("the page's handling never affects the session: players get the ping even if it throws", async () => {
    setup({
      onPing: () => {
        throw new Error('page failed');
      },
    });
    A = await joined('p1', 'Aria');
    B = await joined('p2', 'Bram');
    A.link.receive(ping(10, 10));
    expect(B.link.pings()).toHaveLength(1);
    expect(players.diagnostics().pings.accepted).toBe(1);
  });
});

// ---- The player's ping layer -----------------------------------------------------------------------

describe("player's ping layer", () => {
  let time;
  let layer;
  let svg;
  const event = (id, x = 10, y = 20, name = 'Aria') => ({ type: 'map-ping', surface: 'battle-map', id, x, y, seat: { id: 's1', name } });
  beforeEach(() => {
    time = fakeTimers();
    layer = createPingLayer({ doc: document, setTimer: time.setTimer, clearTimer: time.clearTimer });
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  });

  it('draws a ping at its world point, never catching a press, on top of the map', async () => {
    svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'rect'));
    expect(layer.show(event(1, 120.5, -40), 50)).toBe(true);
    layer.attach(svg);
    const g = svg.lastChild;
    expect(g.getAttribute('class')).toBe('ls-pings');
    expect(g.getAttribute('pointer-events')).toBe('none');
    const node = g.querySelector('.ls-ping');
    expect(node.getAttribute('transform')).toBe('translate(120.5 -40)');
    expect(node.getAttribute('data-ping-id')).toBe('1');
    expect(node.querySelector('.ls-ping-label').textContent).toBe('Aria');
    // A redraw replaces the map's children: attach puts the same layer back on top, pings intact.
    svg.replaceChildren(document.createElementNS('http://www.w3.org/2000/svg', 'rect'));
    layer.attach(svg);
    expect(svg.lastChild).toBe(g);
    expect(svg.querySelectorAll('.ls-ping')).toHaveLength(1);
  });

  it('seat names are text, never markup', async () => {
    layer.show(event(1, 0, 0, '<img src=x onerror=alert(1)>'), 50);
    layer.attach(svg);
    expect(svg.querySelector('img')).toBeNull();
    expect(svg.querySelector('.ls-ping-label').textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('expires after its lifetime, leaving no node and no timer', async () => {
    layer.attach(svg);
    layer.show(event(1), 50);
    time.advance(1000);
    layer.show(event(2), 50);
    expect(layer.count).toBe(2);
    time.advance(PING_LIFETIME_MS - 1000);
    expect([...svg.querySelectorAll('.ls-ping')].map((n) => n.getAttribute('data-ping-id'))).toEqual(['2']);
    time.advance(1000);
    expect(svg.querySelectorAll('.ls-ping')).toHaveLength(0);
    expect(time.pending).toBe(0);
    expect(layer.stats()).toEqual({ showing: 0, shown: 2, expired: 2, replaced: 0 });
  });

  it('ignores a repeated event id, keeps at most MAX_PINGS, and clear() removes every ping and timer at once', async () => {
    layer.attach(svg);
    expect(layer.show(event(1), 50)).toBe(true);
    expect(layer.show(event(1), 50)).toBe(false);
    for (let i = 2; i <= MAX_PINGS + 5; i++) layer.show(event(i), 50);
    expect(layer.count).toBe(MAX_PINGS);
    expect(svg.querySelectorAll('.ls-ping')).toHaveLength(MAX_PINGS);
    expect(svg.querySelector('.ls-ping').getAttribute('data-ping-id')).toBe('6'); // the oldest went first
    expect(time.pending).toBe(MAX_PINGS);
    layer.clear();
    expect(svg.querySelectorAll('.ls-ping')).toHaveLength(0);
    expect(time.pending).toBe(0);
    time.advance(PING_LIFETIME_MS);
    expect(layer.stats().expired).toBe(0);
  });
});
