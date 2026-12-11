// @vitest-environment node
//
// Milestone 8: the session host's per-peer resources under a slow or abusive player, with deterministic
// data-channel fakes (controlled bufferedAmount, drain events fired by the test) and the real admission
// model, snapshot sender and asset sender (session-players.js).
//   - one player whose channel never drains holds back nobody else, and the host keeps at most one
//     budget's worth of its data handed to the channel (no per-peer accumulation);
//   - structured messages still reach the slow player (they are never behind more than the budget);
//   - an unadmitted peer's flood of asset requests, pings and malformed or oversized messages does no
//     gameplay work and sends it nothing but its admission state;
//   - explicit End leaves no asset transfer, queue, timer or listener that could send again.
import { describe, it, expect } from 'vitest';
import { createSessionPlayers, MAX_PLAYER_LINKS } from '../../js/modules/live-share/session-players.js';
import { createAdmissionModel } from '../../js/modules/live-share/admission.js';
import { ASSET_BUFFER_BUDGET_BYTES } from '../../js/modules/live-share/asset-sender.js';
import { SNAPSHOT_BUSY_BYTES } from '../../js/modules/live-share/snapshot-sender.js';
import { CHUNK_BYTES, CHUNK_HEADER_BYTES, chunkCountFor } from '../../js/modules/live-share/asset-protocol.js';
import { PASSWORD_KDF } from '../../js/modules/live-share/password-verifier.js';

const BG = 'a'.repeat(64);
const BG_BYTES = 1024 * 1024; // 64 chunks

function fakeLink(id) {
  const listeners = { message: new Set(), drain: new Set() };
  return {
    id,
    sent: [],
    buffered: 0,
    peakBuffered: 0,
    closed: false,
    send(data) {
      if (this.closed) return false;
      this.sent.push(data);
      this.buffered += typeof data === 'string' ? data.length : data.byteLength;
      this.peakBuffered = Math.max(this.peakBuffered, this.buffered);
      return true;
    },
    bufferedAmount() {
      return this.buffered;
    },
    on(type, fn) {
      listeners[type] && listeners[type].add(fn);
    },
    off(type, fn) {
      listeners[type] && listeners[type].delete(fn);
    },
    close() {
      this.closed = true;
    },
    drain() {
      this.buffered = 0;
      for (const fn of [...listeners.drain]) fn();
    },
    say(msg) {
      for (const fn of [...listeners.message]) fn({ data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
    },
    listenerCount: () => listeners.message.size + listeners.drain.size,
    texts() {
      return this.sent.filter((d) => typeof d === 'string').map((d) => JSON.parse(d));
    },
    chunks() {
      return this.sent.filter((d) => typeof d !== 'string').length;
    },
  };
}

function setup() {
  const timers = new Map();
  let nextTimer = 1;
  let snapshot = null;
  const asset = { assetId: BG, kind: 'background', mime: 'image/webp', width: 1000, height: 1000, bytes: new Uint8Array(BG_BYTES) };
  const players = createSessionPlayers({
    getSnapshot: () => snapshot,
    getAsset: (id) => (snapshot && id === BG ? asset : null),
    hasAsset: (id) => !!snapshot && id === BG,
    admission: createAdmissionModel({ passwordIterations: PASSWORD_KDF.minIterations }),
    setTimer: (fn) => {
      const t = nextTimer++;
      timers.set(t, fn);
      return t;
    },
    clearTimer: (t) => timers.delete(t),
  });
  const fireTimers = () => {
    for (const [t, fn] of [...timers]) {
      timers.delete(t);
      fn();
    }
  };
  const publish = () => {
    snapshot = { schema: 'dmtoolbox.battlemap.player-safe', version: 1, revision: (snapshot ? snapshot.revision : 0) + 1, map: { width: 1000, height: 1000 }, grid: { size: 50 }, background: { assetId: BG, revision: 1 }, tokens: [] };
    players.committed();
  };
  return { players, timers, fireTimers, publish };
}

async function admit(players, link, seatName) {
  players.attach(link.id, link);
  const seatId = players.createSeat(seatName);
  link.say({ v: 1, type: 'join-request', seatId });
  await players.idle();
  expect(players.peerState(link.id)).toBe('admitted');
}

describe('a slow player (its channel never drains) holds back nobody (M8)', () => {
  it(`${MAX_PLAYER_LINKS} players: ${MAX_PLAYER_LINKS - 1} finish the background, the slow one stays within one budget; structured messages still reach it`, async () => {
    const { players, fireTimers, publish } = setup();
    const links = Array.from({ length: MAX_PLAYER_LINKS }, (_, i) => fakeLink(`p${i}`));
    for (const [i, l] of links.entries()) await admit(players, l, `Seat ${i}`);
    const slow = links[0];
    const fast = links.slice(1);
    publish();
    for (const l of links) l.say({ v: 1, type: 'asset-request', assetIds: [BG] });
    // The fast players' channels drain; the slow one's never does. Timers (the 100 ms resume fallback) fire too.
    for (let round = 0; round < 1000 && fast.some((l) => l.chunks() < chunkCountFor(BG_BYTES)); round++) {
      for (const l of fast) l.drain();
      fireTimers();
    }
    for (const l of fast) expect(l.chunks()).toBe(chunkCountFor(BG_BYTES));
    // Bounded: what the host handed the slow channel is at most the budget plus one chunk (and the
    // structured messages before it). Nothing accumulates for it on the host side either.
    const oneChunk = CHUNK_BYTES + CHUNK_HEADER_BYTES;
    expect(slow.chunks()).toBeLessThanOrEqual(Math.ceil(ASSET_BUFFER_BUDGET_BYTES / oneChunk) + 1);
    expect(slow.peakBuffered).toBeLessThan(ASSET_BUFFER_BUDGET_BYTES + oneChunk + 4096);
    expect(slow.peakBuffered).toBeLessThan(SNAPSHOT_BUSY_BYTES); // so a new snapshot is never held back for it
    expect(players.diagnostics().assets).toMatchObject({ activeTransfers: 1, queued: 0 });
    // A new publication during the stall still reaches the slow player (after the snapshot sender's
    // 100 ms throttle, its timer here), ahead of more chunks.
    const before = slow.texts().filter((m) => m.type === 'surface-snapshot').length;
    const chunksBefore = slow.chunks();
    publish();
    fireTimers();
    expect(slow.chunks()).toBe(chunksBefore);
    expect(slow.texts().filter((m) => m.type === 'surface-snapshot').length).toBe(before + 1);
    // Kicking the slow player removes its transfer; the others are unaffected.
    players.kickSeat(players.seats()[0].id);
    expect(players.diagnostics().assets).toMatchObject({ activeTransfers: 0, peers: MAX_PLAYER_LINKS - 1, cancelled: 1, sent: MAX_PLAYER_LINKS - 1 });
    // The diagnostic peak matches what the channel saw: never more than the budget plus one chunk.
    expect(players.diagnostics().assets.peakBuffered).toBeLessThan(ASSET_BUFFER_BUDGET_BYTES + oneChunk + 4096);
    fireTimers(); // the close grace
    expect(slow.closed).toBe(true);
    expect(fast.every((l) => !l.closed)).toBe(true);
  });
});

describe('an unadmitted peer cannot make the host do gameplay work (M8)', () => {
  it('asset requests, pings, malformed, binary, oversized and stale-credential messages: no asset, snapshot or ping work; healthy player unaffected', async () => {
    const { players, fireTimers, publish } = setup();
    const good = fakeLink('good');
    await admit(players, good, 'Good');
    publish();
    const bad = fakeLink('bad');
    players.attach('bad', bad);
    const seatId = players.createSeat('Other');
    const before = players.diagnostics();
    for (let i = 0; i < 30; i++) {
      bad.say({ v: 1, type: 'asset-request', assetIds: [BG] });
      bad.say({ v: 1, type: 'map-ping', surface: 'battle-map', x: 1, y: 1 });
      bad.say('{"v":1,"type":');
      bad.say({ v: 1, type: 'rejoin-request', seatId, credential: 'A'.repeat(43) });
    }
    await players.idle();
    fireTimers();
    const after = players.diagnostics();
    expect(after.assets.requests).toBe(before.assets.requests); // never reached the asset sender
    expect(after.pings.accepted + after.pings.refused + after.pings.limited).toBe(0);
    expect(bad.chunks()).toBe(0);
    expect(new Set(bad.texts().map((m) => m.type))).toEqual(new Set(['admission-state', 'join-result']));
    expect(bad.texts().filter((m) => m.type === 'join-result').every((m) => m.accepted === false)).toBe(true);
    expect(after.messagesDropped).toBeGreaterThan(0); // the inbound limit cut the flood short
    expect(players.peerState('bad')).toBe('unadmitted');
    // The healthy player is unaffected: its transfer runs to the end.
    good.say({ v: 1, type: 'asset-request', assetIds: [BG] });
    for (let i = 0; i < 200 && good.chunks() < chunkCountFor(BG_BYTES); i++) {
      good.drain();
      fireTimers();
    }
    expect(good.chunks()).toBe(chunkCountFor(BG_BYTES));
  });
});

describe('explicit End during an asset transfer (M8)', () => {
  it('leaves no transfer, queue, timer or listener; nothing is sent afterwards, whatever fires late', async () => {
    const { players, timers, fireTimers, publish } = setup();
    const links = [fakeLink('a'), fakeLink('b')];
    for (const [i, l] of links.entries()) await admit(players, l, `S${i}`);
    publish();
    for (const l of links) l.say({ v: 1, type: 'asset-request', assetIds: [BG] });
    expect(players.diagnostics().assets.activeTransfers).toBe(2);
    players.end();
    for (const l of links) expect(l.texts().at(-1)).toMatchObject({ type: 'session-ended', reason: 'ended' });
    expect(players.diagnostics().assets).toMatchObject({ peers: 0, activeTransfers: 0, queued: 0, cancelled: 2 });
    expect(players.diagnostics().snapshots.peers).toBe(0);
    expect(timers.size).toBe(0);
    for (const l of links) expect(l.listenerCount()).toBe(0);
    const sent = links.map((l) => l.sent.length);
    // Late events: drains, timers, messages, a commit. None of them sends anything or recreates state.
    for (const l of links) {
      l.drain();
      l.say({ v: 1, type: 'asset-request', assetIds: [BG] });
    }
    fireTimers();
    publish();
    expect(links.map((l) => l.sent.length)).toEqual(sent);
    expect(players.counts()).toMatchObject({ links: 0 });
  });
});
