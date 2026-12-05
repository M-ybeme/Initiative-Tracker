/**
 * Live Share Milestone 7A.1: a valid seat credential reclaims its seat even while the old transport
 * still looks connected (session-players.js + admission.js), with the real admission model, gate,
 * protocol v1 and senders, and fake links that record every send.
 *
 * What it proves: the credential is the authority (first valid reclaim wins and rotates); the old
 * transport is closed quietly (no session-ended), leaves both senders and the ping limiter, and from
 * the model's decision on is refused everything a seat allows, before its link has closed and even
 * while it is still a sender member; its later close (detach) changes nothing for the new owner;
 * DM actions on the seat reach the new owner; no peer id ever reaches a player.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createSessionPlayers, CLOSE_GRACE_MS } from '../../js/modules/live-share/session-players.js';
import { createAdmissionModel, CREDENTIAL_PATTERN } from '../../js/modules/live-share/admission.js';

const ASSET_ID = 'a'.repeat(64);

function fakeLink() {
  const listeners = new Map();
  return {
    sent: [], // parsed JSON, or { chunk: true }
    closed: false,
    onSend: null, // a hook run after each recorded send: lets a test act "between" two host steps
    send(data, ...rest) {
      if (this.closed) return false;
      const msg = typeof data === 'string' ? JSON.parse(data) : { chunk: true };
      this.sent.push(msg);
      if (this.onSend) this.onSend(msg, ...rest);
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
    types() {
      return this.sent.map((m) => (m.chunk ? 'chunk' : m.type));
    },
    last(type) {
      return this.sent.filter((m) => m.type === type).at(-1);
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
  };
}

// An 800 x 600 Battle Map at the origin (pings at 400,300 land on it), with one custom asset committed.
const mapSnapshot = (revision = 3) => ({
  schema: 'dmtoolbox.battlemap.player-safe',
  version: 4,
  revision,
  map: { width: 800, height: 600 },
  mapTransform: { scale: 1, x: 0, y: 0 },
  background: null,
  grid: { size: 50, unitsPerCell: 5, offsetX: 0, offsetY: 0, show: true, color: '#6aa5ff', alpha: 0.35 },
  tokens: [{ id: 't1', name: 'Hero', x: 100, y: 100, w: 50, h: 50, rot: 0, conditions: [], assetId: null, presetId: null, aura: null, visionCone: null }],
  measurements: [],
});

const join = (seatId) => ({ v: 1, type: 'join-request', seatId });
const rejoin = (seatId, credential) => ({ v: 1, type: 'rejoin-request', seatId, credential });
const ping = (x = 400, y = 300) => ({ v: 1, type: 'map-ping', surface: 'battle-map', x, y });
const assetRequest = () => ({ v: 1, type: 'asset-request', assetIds: [ASSET_ID] });
const GAMEPLAY = ['surface-snapshot', 'asset-meta', 'asset-abort', 'chunk', 'session-state', 'map-ping'];
const gameplayOf = (link) => link.types().filter((t) => GAMEPLAY.includes(t));

let time;
let snapshot;
let players;
function setup() {
  time = fakeTimers();
  snapshot = mapSnapshot();
  const asset = { assetId: ASSET_ID, kind: 'token', mime: 'image/png', bytes: new Uint8Array(100), width: 10, height: 10 };
  players = createSessionPlayers({
    getSnapshot: () => snapshot,
    getAsset: (id) => (id === ASSET_ID ? asset : null),
    hasAsset: (id) => id === ASSET_ID,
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

let seat;
let other;
let old; // p1's link: the "stale" transport, still open on the host
let credentialA;
let bystander; // p9 holds another seat throughout
beforeEach(async () => {
  setup();
  seat = players.createSeat('Aria');
  other = players.createSeat('Bram');
  old = connect('p1');
  old.receive(join(seat));
  await players.idle();
  credentialA = old.last('join-result').credential;
  bystander = connect('p9');
  bystander.receive(join(other));
  await players.idle();
  expect(players.seats().map((s) => [s.state, s.peerId])).toEqual([
    ['claimed', 'p1'],
    ['claimed', 'p9'],
  ]);
});

describe('7A.1 seat takeover: the new transport gets the seat', () => {
  it('the reclaim succeeds over a still-connected claim: rotated credential, normal admission, current map and assets', async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    const result = fresh.last('join-result');
    expect(result).toEqual({ v: 1, type: 'join-result', accepted: true, seat: { id: seat, name: 'Aria' }, credential: expect.stringMatching(CREDENTIAL_PATTERN) });
    expect(result.credential).not.toBe(credentialA);
    expect(players.peerState('p2')).toBe('admitted');
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    // The normal admission path: session state, then the current snapshot; assets on request.
    expect(fresh.types()).toEqual(['admission-state', 'join-result', 'session-state', 'surface-snapshot']);
    expect(fresh.last('surface-snapshot').revision).toBe(3);
    fresh.receive(assetRequest());
    expect(fresh.types().slice(4)).toEqual(['asset-meta', 'chunk']);
    // Still a member of both senders: a new commit reaches it.
    snapshot = mapSnapshot(4);
    time.advance(500);
    players.committed();
    expect(fresh.last('surface-snapshot').revision).toBe(4);
    expect(bystander.last('surface-snapshot').revision).toBe(4);
    expect(players.diagnostics()).toMatchObject({ replaced: 1, sendsBlocked: 0 });
  });

  it('the player wire carries no transport identity: join-result has exactly its usual fields, and no peer id appears anywhere', async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(Object.keys(fresh.last('join-result')).sort()).toEqual(['accepted', 'credential', 'seat', 'type', 'v']);
    expect(Object.keys(fresh.last('join-result').seat).sort()).toEqual(['id', 'name']);
    for (const link of [fresh, old, bystander]) {
      expect(JSON.stringify(link.sent)).not.toMatch(/"p1"|"p2"|"p9"|replaced/);
    }
  });
});

describe('7A.1 seat takeover: the old transport', () => {
  it('is closed at once and quietly: no session-ended (being replaced is not a removal), no further game state', async () => {
    const before = old.sent.length;
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(old.closed).toBe(true);
    expect(old.sent.slice(before)).toEqual([]); // nothing at all, session-ended included
    expect(players.peerState('p1')).toBe('unadmitted'); // still registered until its link reports the close
    expect(players.counts()).toMatchObject({ admitted: 2, closing: 1 });
    // Not a sender member: a new commit and asset traffic don't reach it (and the gate isn't even asked).
    snapshot = mapSnapshot(4);
    time.advance(500);
    players.committed();
    expect(old.sent.slice(before)).toEqual([]);
    expect(players.diagnostics().sendsBlocked).toBe(0);
  });

  it("its later close (detach) changes nothing for the new owner: seat, credential, senders, pings", async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    const credentialB = fresh.last('join-result').credential;
    players.detach('p1'); // the old link's close callback, arriving late
    time.advance(CLOSE_GRACE_MS * 5);
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    expect(players.peerState('p2')).toBe('admitted');
    expect(players.peerState('p1')).toBeNull();
    snapshot = mapSnapshot(5);
    players.committed();
    expect(fresh.last('surface-snapshot').revision).toBe(5);
    fresh.receive(ping());
    expect(fresh.last('map-ping')).toMatchObject({ seat: { id: seat, name: 'Aria' } });
    expect(fresh.closed).toBe(false);
    // B is still the seat's only credential: it reclaims (and A doesn't).
    const third = connect('p3');
    third.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(third.last('join-result')).toEqual({ v: 1, type: 'join-result', accepted: false, reason: 'invalid-credential' });
    third.receive(rejoin(seat, credentialB));
    await players.idle();
    expect(third.last('join-result')).toMatchObject({ accepted: true, seat: { id: seat } });
  });

  it("a link whose close reports synchronously (PeerLink emits 'close' inside close(), and the host page then detaches) is handled re-entrantly", async () => {
    // live-share-host.js: link.on('close', () => sessionPlayers.detach(peerId)).
    old.close = function () {
      this.closed = true;
      players.detach('p1');
    };
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(old.closed).toBe(true);
    expect(players.peerState('p1')).toBeNull();
    expect(players.peerState('p2')).toBe('admitted');
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    expect(fresh.types()).toEqual(['admission-state', 'join-result', 'session-state', 'surface-snapshot']);
    expect(players.counts()).toEqual({ links: 2, admitted: 2, waiting: 0, closing: 0 });
    snapshot = mapSnapshot(4);
    time.advance(500);
    players.committed();
    expect(fresh.last('surface-snapshot').revision).toBe(4);
  });

  it('a stale old credential presented afterwards (by the old transport or anyone) is invalid-credential; the new claim is untouched', async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    const late = connect('p3');
    late.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(late.last('join-result')).toEqual({ v: 1, type: 'join-result', accepted: false, reason: 'invalid-credential' });
    expect(gameplayOf(late)).toEqual([]);
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    expect(fresh.closed).toBe(false);
  });
});

describe('7A.1 seat takeover: concurrent reclaims', () => {
  it('two new transports presenting the same credential: exactly one wins; the loser is invalid-credential and sees no map', async () => {
    const p2 = connect('p2');
    const p3 = connect('p3');
    p2.receive(rejoin(seat, credentialA));
    await players.idle();
    p3.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(p2.last('join-result')).toMatchObject({ accepted: true });
    expect(p3.last('join-result')).toEqual({ v: 1, type: 'join-result', accepted: false, reason: 'invalid-credential' });
    expect(gameplayOf(p3)).toEqual([]);
    expect(players.peerState('p3')).toBe('unadmitted');
    expect(p2.closed || p3.closed).toBe(false); // the loser isn't closed: it may still join another seat
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    expect(players.diagnostics().replaced).toBe(1);
  });
});

describe('7A.1 seat takeover: the handoff race (authorization follows the model, not the transport)', () => {
  it("messages from the old transport after the model moved the seat, before its link is closed, are refused; nothing is sent to it", async () => {
    const fresh = connect('p2');
    const before = old.sent.length;
    // Run "between" the model's decision and the host's cleanup of the old transport: the moment the
    // new peer's join-result goes out, the old peer is still a registered, open link, not yet marked
    // closing and still a member of both senders.
    let raced = false;
    fresh.onSend = (msg) => {
      if (raced || msg.type !== 'join-result') return;
      raced = true;
      expect(old.closed).toBe(false);
      expect(players.peerState('p1')).toBe('unadmitted');
      old.receive(ping());
      old.receive(assetRequest());
      // A commit lands in the same window: the snapshot sender still lists the old peer, the gate refuses it.
      snapshot = mapSnapshot(4);
      time.advance(500);
      players.committed();
    };
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(raced).toBe(true);
    const d = players.diagnostics();
    expect(d.pings).toEqual({ accepted: 0, limited: 0, refused: 0 }); // the ping never reached the ping handler
    expect(d.messagesRefused).toBe(2);
    expect(d.lastRefused).toBe('asset-request while unadmitted');
    expect(old.sent.slice(before)).toEqual([]); // no snapshot, asset, ping or anything else
    expect(bystander.types().filter((t) => t === 'map-ping')).toEqual([]);
    // The new owner is healthy: it pings, gets assets.
    fresh.onSend = null;
    fresh.receive(ping());
    expect(fresh.last('map-ping')).toMatchObject({ seat: { id: seat, name: 'Aria' } });
    expect(bystander.last('map-ping')).toMatchObject({ seat: { id: seat } });
    fresh.receive(assetRequest());
    expect(fresh.types()).toContain('chunk');
  });

  it('once the takeover is done, the old transport can neither ping, request assets nor leave the new owner\'s seat', async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    const before = old.sent.length;
    old.receive(ping());
    old.receive(assetRequest());
    old.receive({ v: 1, type: 'leave' });
    await players.idle();
    old.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(old.sent.slice(before)).toEqual([]);
    expect(players.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p2' });
    expect(players.diagnostics().pings.accepted).toBe(0);
    fresh.receive(ping());
    expect(players.diagnostics().pings.accepted).toBe(1);
  });
});

describe('7A.1 seat takeover: DM actions reach the new owner', () => {
  for (const [op, reason, state] of [
    ['kickSeat', 'kicked', 'available'],
    ['resetSeat', 'seat-reset', 'available'],
    ['disableSeat', 'seat-disabled', 'disabled'],
  ]) {
    it(`${op} after a takeover removes the new owner (${reason}); the old transport's stale callbacks change nothing`, async () => {
      const fresh = connect('p2');
      fresh.receive(rejoin(seat, credentialA));
      await players.idle();
      const credentialB = fresh.last('join-result').credential;
      const oldBefore = old.sent.length;
      players[op](seat);
      expect(fresh.last('session-ended')).toEqual({ v: 1, type: 'session-ended', reason });
      expect(old.sent.slice(oldBefore)).toEqual([]); // the old transport is told nothing
      players.detach('p1'); // the old link's late close
      expect(players.seats()[0]).toMatchObject({ state, peerId: null });
      time.advance(CLOSE_GRACE_MS);
      expect(fresh.closed).toBe(true);
      expect(bystander.closed).toBe(false);
      // Neither credential gets the seat back.
      if (op === 'disableSeat') players.enableSeat(seat);
      for (const [id, c] of [
        ['p5', credentialA],
        ['p6', credentialB],
      ]) {
        const l = connect(id);
        l.receive(rejoin(seat, c));
        await players.idle();
        expect(l.last('join-result'), `${op} ${id}`).toMatchObject({ accepted: false, reason: 'invalid-credential' });
      }
    });
  }

  it("the new owner's own leave releases the seat; the old transport's late close doesn't bring anything back", async () => {
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    fresh.receive({ v: 1, type: 'leave' });
    await players.idle();
    expect(fresh.last('session-ended')).toEqual({ v: 1, type: 'session-ended', reason: 'left' });
    players.detach('p1');
    expect(players.seats()[0]).toMatchObject({ state: 'available', peerId: null });
  });
});

describe('7A.1 seat takeover: lock and password', () => {
  it('works while the room is locked and password-protected; the valid credential needs neither', async () => {
    await players.setPassword('secret');
    players.setLocked(true);
    const fresh = connect('p2');
    fresh.receive(rejoin(seat, credentialA));
    await players.idle();
    expect(fresh.last('join-result')).toMatchObject({ accepted: true, seat: { id: seat } });
    expect(old.closed).toBe(true);
  });
});
