// Live Share Milestone 7D: recovery hardening of the integrated system (7A player reconnect, 7B relay
// grace/resume, 7C host refresh), on real peers.
//
// Each test attacks one invariant that the feature tests (live-share-reconnect.spec.js,
// live-share-host-recovery.spec.js) only touch once:
//   - repeated recovery cycles (player x5, host x3) leave one socket, one peer link, no listener or
//     timer growth, a new credential each time and the old one dead;
//   - the host/player failure orderings converge on exactly one reclaim;
//   - the relay's grace deadline, a host page that is offline while it reloads, and a player that is
//     offline, all fail or succeed deterministically, never into a new room;
//   - End racing a reload, a crash with no pagehide, a queued second tab under repeated reloads;
//   - stale credentials and stale resume tokens after several rotations;
//   - storage that starts failing mid-session, including right after a resume rotated the token;
//   - password/lock/seat churn across several reloads;
//   - saved-vs-draft, hidden-token and fog privacy across republication; a large background;
//   - pings and gameplay data only ever reach admitted, current transports.
// Fault injection is deterministic: storage exceptions, relay sockets pointed at a closed port while a
// flag is set, the player's own link closed by hand, CDP Page.crash for a crash without pagehide.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { RELAY } from '../helpers/live-share.js';
import {
  openHost,
  openSessionPage,
  openBattleMap,
  hostSnapshot,
  importMap,
  makeMap,
  watchErrors,
  recordHostSends,
  recordPlayerTraffic,
  startRoom,
  addSeat,
  seatAction,
  renameSeat,
  chooseSeat,
  setRoomPassword,
  removeRoomPassword,
  setRoomLocked,
  endSession,
  sentText,
  screenOf,
  tokenMenu,
  save,
  playerBackgroundPixels,
  SECRET,
  COVER,
} from '../helpers/battlemap-live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const HOST_KEY = 'dmtoolbox.liveShare.hostRecovery.v1';
const MARKER_KEY = 'dmtoolbox.liveShare.recovering';
const SEAT_PREFIX = 'dmtoolbox.liveShare.seat.v1:';
const BARD = { id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true };
const LICH = { id: 't_lich', name: 'Secret Lich', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 300, y: 300, w: 50, h: 50, rot: 0, visibleToPlayers: false };
const MAP = '[data-testid="player-map"]';
const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const roomOf = (joinUrl) => new URLSearchParams(new URL(joinUrl).hash.slice(1)).get('room');

// ---- Instrumentation ----------------------------------------------------------------------------
// Player: live relay sockets and peer connections, data channel sends, presentation states, listeners
// for online/offline/visibilitychange, pending timers, and a switch that points new relay sockets at a
// closed port (a relay that can't be reached) while set.
function instrumentPlayer() {
  window.__blockRelay = false;
  window.__ws = { opened: 0, live: 0 };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(url, ...rest) {
      const blocked = window.__blockRelay && String(url).includes('/rooms/');
      super(blocked ? 'ws://127.0.0.1:9/rooms/blocked' : url, ...rest);
      window.__ws.opened += 1;
      window.__ws.live += 1;
      let done = false;
      this.addEventListener('close', () => {
        if (!done) window.__ws.live -= 1;
        done = true;
      });
    }
  };
  window.__pc = { created: 0, live: 0 };
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new PC(...args);
    window.__pc.created += 1;
    window.__pc.live += 1;
    let done = false;
    const close = pc.close.bind(pc);
    pc.close = () => {
      if (!done) window.__pc.live -= 1;
      done = true;
      return close();
    };
    return pc;
  };
  window.RTCPeerConnection.prototype = PC.prototype;
  window.__sent = [];
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    if (typeof data === 'string') {
      try {
        window.__sent.push(JSON.parse(data).type);
      } catch {
        window.__sent.push('unparsed');
      }
    }
    return send.call(this, data);
  };
  window.__listeners = {};
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type, ...rest) => {
      if (['online', 'offline', 'visibilitychange'].includes(type)) window.__listeners[type] = (window.__listeners[type] || 0) + 1;
      return add(type, ...rest);
    };
  }
  window.__timers = new Set();
  const st = window.setTimeout;
  const ct = window.clearTimeout;
  window.setTimeout = (fn, ms, ...a) => {
    const id = st(
      (...x) => {
        window.__timers.delete(id);
        if (typeof fn === 'function') fn(...x);
      },
      ms,
      ...a
    );
    window.__timers.add(id);
    return id;
  };
  window.clearTimeout = (id) => {
    window.__timers.delete(id);
    return ct(id);
  };
  window.__states = [];
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('ls-player');
    if (!el) return;
    const push = () => {
      if (window.__states.at(-1) !== el.dataset.state) window.__states.push(el.dataset.state);
    };
    push();
    new MutationObserver(push).observe(el, { attributes: true });
  });
}
// The DM's profile: every relay socket a Live Share page opens (kind: register / resume), kept in
// sessionStorage so it survives the page's reloads; a switch (sessionStorage) that points them at a
// closed port; the ownership states; a switch that makes the host record's writes throw.
function instrumentHost() {
  if (location.protocol === 'about:') return; // no storage there (the DM page navigated away)
  const log = (kind) => {
    try {
      const list = JSON.parse(sessionStorage.getItem('__hostWs') || '[]');
      list.push(kind);
      sessionStorage.setItem('__hostWs', JSON.stringify(list));
    } catch {}
  };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(url, ...rest) {
      const u = String(url);
      const relayed = u.includes('/rooms/') && u.includes('role=host');
      const until = Number(sessionStorage.getItem('__blockRelayUntil') || 0);
      const blocked = relayed && Date.now() < until;
      if (relayed) log(`${u.includes('resume=1') ? 'resume' : 'register'}${blocked ? ':blocked' : ''}`);
      super(blocked ? 'ws://127.0.0.1:9/rooms/blocked' : url, ...rest);
      if (relayed) (window.__relaySockets = window.__relaySockets || []).push(this);
    }
  };
  // Firefox's order when a page is left (seen in Firefox 7D runs): beforeunload, then the page's open
  // WebSockets close with 1001 "going away" (clean), then pagehide. Chromium fires no close first. While
  // __firefoxUnload is set (sessionStorage), the relay socket reports that close the way Firefox does.
  window.addEventListener('beforeunload', () => {
    if (sessionStorage.getItem('__firefoxUnload') !== '1') return;
    for (const ws of window.__relaySockets || []) {
      if (ws.readyState === WebSocket.OPEN && typeof ws.onclose === 'function') ws.onclose(new CloseEvent('close', { code: 1001, reason: '', wasClean: true }));
    }
  });
  // Host-record writes throw while armed (set before a reload: armed in the next document only).
  const armed = sessionStorage.getItem('__failHostWrites') === 'next' ? 'now' : sessionStorage.getItem('__failHostWrites');
  if (armed === 'now') sessionStorage.setItem('__failHostWrites', 'now');
  const real = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === 'dmtoolbox.liveShare.hostRecovery.v1' && (window.__failHostWrites || sessionStorage.getItem('__failHostWrites') === 'now')) throw new DOMException('quota', 'QuotaExceededError');
    return real.call(this, k, v);
  };
  window.__owner = [];
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('ls-owner');
    if (!el) return;
    const push = () => {
      if (window.__owner.at(-1) !== el.dataset.state) window.__owner.push(el.dataset.state);
    };
    push();
    new MutationObserver(push).observe(el, { attributes: true });
  });
}

// ---- Helpers ------------------------------------------------------------------------------------
const state = (player) => player.getByTestId('player');
const panel = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());
const read = (page, name) => page.evaluate((n) => window[n], name);
const sentCount = (player, type) => player.evaluate((t) => window.__sent.filter((x) => x === t).length, type);
const seatRecord = (player, joinUrl) => player.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), SEAT_PREFIX + roomOf(joinUrl));
const hostRecord = async (session) => JSON.parse(await session.evaluate((k) => sessionStorage.getItem(k), HOST_KEY));
const hostRecordText = (session) => session.evaluate((k) => sessionStorage.getItem(k), HOST_KEY);
const hostSockets = async (session) => JSON.parse((await session.evaluate(() => sessionStorage.getItem('__hostWs'))) || '[]');
const markerText = (page) => page.evaluate((key) => localStorage.getItem(key), MARKER_KEY);
const pingCount = (player) => player.locator(`${MAP} .ls-ping`).count();
const receivedTypes = (player) => player.evaluate(() => window.__lsLog.map((m) => m.type));
const seatStates = (session) =>
  session.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.querySelector('[data-testid="seat-label"]').textContent, r.dataset.state]));
const dropLink = (player) => player.evaluate(() => window.__lsPlayerChannel.close());
const verifierOf = async (session, seatId) => ((await hostRecord(session)).admissionState.seats.find((s) => s.id === seatId) || {}).claim;

async function openPlayer(browser, joinUrl, { record } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  if (record) {
    await context.addInitScript(
      ([key, value]) => {
        if (!window.name.includes('seeded')) sessionStorage.setItem(key, value);
        window.name += 'seeded';
      },
      [SEAT_PREFIX + roomOf(joinUrl), JSON.stringify(record)]
    );
  }
  await context.addInitScript(instrumentPlayer);
  await context.addInitScript(recordPlayerTraffic);
  const player = await context.newPage();
  const errors = watchErrors(player);
  await player.goto(joinUrl);
  return { context, player, errors };
}
async function joinedPlayer(browser, joinUrl, name, options = {}) {
  const p = await openPlayer(browser, joinUrl);
  await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
  expect(await chooseSeat(p.player, name, options)).toBe(`Joined as ${name}`);
  await expect(state(p.player)).toHaveAttribute('data-state', /connected|joined-loading/, { timeout: 15000 });
  return p;
}
async function reloadSession(session, { live = true } = {}) {
  session.once('dialog', (d) => d.accept());
  await session.reload();
  if (live) await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
}
async function dm(browser, { map = true, tokens = [BARD, LICH], mapOptions } = {}) {
  const ctxHost = await openHost(browser, undefined, { start: false });
  await ctxHost.hostContext.addInitScript(instrumentHost);
  // The session page was opened before the init script: reload it once so it is instrumented.
  await ctxHost.session.reload();
  await expect(ctxHost.session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
  let mapUrl = null;
  if (map) {
    mapUrl = await makeMap(ctxHost.host, mapOptions);
    await importMap(ctxHost.host, mapUrl, { tokens });
    await expect.poll(async () => (await hostSnapshot(ctxHost.host))?.background, { timeout: 15000 }).not.toBeNull();
  }
  return { ...ctxHost, mapUrl, joinUrl: await startRoom(ctxHost.session) };
}
// A raw host resume attempt with `token` against the relay: the close code (4403: refused).
const tryResume = (page, joinUrl, token) =>
  page.evaluate(
    ([relay, room, t]) =>
      new Promise((resolve) => {
        const ws = new WebSocket(`${relay}/rooms/${room}?role=host&resume=1`);
        ws.onopen = () => ws.send(JSON.stringify({ type: 'resume', token: t }));
        ws.onmessage = (e) => {
          if (JSON.parse(e.data).type === 'resumed') {
            resolve('RESUMED');
            ws.close();
          }
        };
        ws.onclose = (e) => resolve(e.code);
      }),
    [RELAY, roomOf(joinUrl), token]
  );
async function drag(host, world, dx, dy) {
  const at = await screenOf(host, world.x, world.y);
  await host.mouse.move(at.x, at.y);
  await host.mouse.down();
  await host.mouse.move(at.x + dx, at.y + dy, { steps: 8 });
  await host.mouse.up();
}

test.describe('Live Share recovery hardening (7D)', () => {
  test('one player, six recoveries in one tab (four link drops, two reloads): same seat, a new credential each time, the old one dead, one socket and one peer link, no listener or timer growth, map and pings each time', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
    const aria = await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const B = await joinedPlayer(browser, joinUrl, 'Brom');
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    const credentials = [(await seatRecord(A.player, joinUrl)).credential];
    const baseline = { timers: (await A.player.evaluate(() => window.__timers.size)), listeners: await read(A.player, '__listeners') };
    const plan = ['drop', 'drop', 'reload', 'drop', 'drop', 'reload'];
    for (const [i, how] of plan.entries()) {
      const pingsBefore = (await receivedTypes(B.player)).filter((t) => t === 'map-ping').length;
      if (how === 'drop') await dropLink(A.player);
      else await A.player.reload();
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
      await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
      await expect.poll(async () => (await seatRecord(A.player, joinUrl)).credential, { timeout: 10000 }).not.toBe(credentials.at(-1));
      const current = (await seatRecord(A.player, joinUrl)).credential;
      expect(credentials).not.toContain(current);
      credentials.push(current);
      expect((await seatRecord(A.player, joinUrl)).seatId).toBe(aria);
      // The host keeps only the newest credential's verifier: every earlier credential is dead.
      await expect.poll(() => verifierOf(session, aria), { timeout: 10000 }).toEqual({ credentialVerifier: sha256Hex(current) });
      // One live relay socket, one live peer connection; listeners registered once per page load.
      await expect.poll(async () => (await read(A.player, '__ws')).live, { timeout: 10000 }).toBe(1);
      await expect.poll(async () => (await read(A.player, '__pc')).live, { timeout: 10000 }).toBe(1);
      expect(await read(A.player, '__listeners')).toEqual(baseline.listeners);
      expect((await A.player.evaluate(() => window.__timers.size)), `cycle ${i + 1}`).toBeLessThanOrEqual(baseline.timers + 3);
      // The map is current and pings work.
      await expect(A.player.getByTestId('map-status')).toHaveText(/^Live — revision /, { timeout: 15000 });
      await A.player.locator(MAP).scrollIntoViewIfNeeded();
      await A.player.locator(MAP).click();
      // A new ping from A reaches B (counted as messages: a marker from the last cycle may still show).
      await expect.poll(async () => (await receivedTypes(B.player)).filter((t) => t === 'map-ping').length, { timeout: 10000 }).toBe(pingsBefore + 1);
    }
    // Every earlier credential, presented by another tab, is refused (and disturbs nobody).
    const stale = await openPlayer(browser, joinUrl, { record: { v: 1, seatId: aria, credential: credentials[2], savedAt: Date.now() } });
    await expect(state(stale.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected');
    expect(await seatRecord(stale.player, joinUrl)).toBeNull();

    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    await hostContext.close();
    for (const p of [A, B, stale]) await p.context.close();
  });

  test('three host reloads with two players and the Battle Map: same room, a new token and new credentials each time, one rejoin per player per reload, one republish, no repeated background transfer, no duplicate links', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dm(browser);
    const ids = { Aria: await addSeat(session, 'Aria'), Brom: await addSeat(session, 'Brom') };
    const players = { Aria: await joinedPlayer(browser, joinUrl, 'Aria'), Brom: await joinedPlayer(browser, joinUrl, 'Brom') };
    for (const p of Object.values(players)) await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    const tokens = [(await hostRecord(session)).resumeToken];
    const creds = { Aria: [(await seatRecord(players.Aria.player, joinUrl)).credential], Brom: [(await seatRecord(players.Brom.player, joinUrl)).credential] };
    const before = await hostSnapshot(host);
    for (let round = 1; round <= 3; round++) {
      const chunksBefore = {};
      for (const [n, p] of Object.entries(players)) chunksBefore[n] = (await receivedTypes(p.player)).filter((t) => t === 'chunk' || t === 'asset-chunk').length;
      await reloadSession(session);
      expect(await session.getByTestId('join-link').textContent()).toBe(joinUrl);
      for (const [n, p] of Object.entries(players)) {
        await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
        await expect(p.player.getByTestId('join-status')).toHaveText(`Joined as ${n}`);
        await expect.poll(async () => (await seatRecord(p.player, joinUrl)).credential, { timeout: 10000 }).not.toBe(creds[n].at(-1));
        creds[n].push((await seatRecord(p.player, joinUrl)).credential);
        expect(await sentCount(p.player, 'rejoin-request')).toBe(round);
        expect((await read(p.player, '__ws')).opened).toBe(1); // waited on its one relay socket every time
        await expect.poll(async () => (await read(p.player, '__pc')).live, { timeout: 10000 }).toBe(1);
        await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
        await expect.poll(() => verifierOf(session, ids[n]), { timeout: 10000 }).toEqual({ credentialVerifier: sha256Hex(creds[n].at(-1)) });
      }
      await expect(session.getByTestId('player-count')).toHaveText('2 players joined');
      const record = await hostRecord(session);
      expect(record.roomId).toBe(roomOf(joinUrl));
      expect(tokens).not.toContain(record.resumeToken);
      tokens.push(record.resumeToken);
      // The Battle Map offered once; the same content; players already had the image: no transfer.
      await expect.poll(async () => (await panel(session)).recovery.surfaceRepublishCount, { timeout: 15000 }).toBe(1);
      await session.waitForTimeout(1500);
      expect((await panel(session)).recovery.surfaceRepublishCount).toBe(1);
      expect({ ...(await hostSnapshot(host)), revision: 0 }).toEqual({ ...before, revision: 0 });
      for (const [n, p] of Object.entries(players)) {
        const chunks = (await receivedTypes(p.player)).filter((t) => t === 'chunk' || t === 'asset-chunk').length;
        expect(chunks, `${n} round ${round}`).toBe(chunksBefore[n]);
      }
      const d = await panel(session);
      expect(Object.keys(d.peers)).toHaveLength(2);
      expect(d.recovery.hostResumeAttempts).toBe(1);
    }
    // The page registered once and resumed three times, never registering a second room.
    expect(await hostSockets(session)).toEqual(['register', 'resume', 'resume', 'resume']);
    // Stale tokens (A, B after C, D): refused; the room is untouched.
    for (const stale of tokens.slice(0, -1)) expect(await tryResume(players.Aria.player, joinUrl, stale)).toBe(4403);
    await players.Aria.player.waitForTimeout(500);
    for (const p of Object.values(players)) await expect(state(p.player)).toHaveAttribute('data-state', 'connected');
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live');

    expect(hostErrors).toEqual([]);
    for (const p of Object.values(players)) expect(p.errors).toEqual([]);
    await hostContext.close();
    for (const p of Object.values(players)) await p.context.close();
  });

  for (const order of ['player drops first', 'host away first']) {
    test(`race: the host reloads while the player's link fails (${order}): one reclaim, no second loop, the old transport powerless`, async ({ browser }) => {
      test.setTimeout(120000);
      const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
      await addSeat(session, 'Aria');
      await addSeat(session, 'Brom');
      const A = await joinedPlayer(browser, joinUrl, 'Aria');
      const B = await joinedPlayer(browser, joinUrl, 'Brom');
      const sessionUrl = session.url();
      if (order === 'player drops first') {
        await dropLink(A.player);
        await expect(state(A.player)).toHaveAttribute('data-state', /reconnecting/, { timeout: 5000 });
        session.once('dialog', (d) => d.accept());
        await session.goto('about:blank');
      } else {
        session.once('dialog', (d) => d.accept());
        await session.goto('about:blank');
        await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 10000 });
        await A.player.evaluate(() => window.__lsPlayerChannel && window.__lsPlayerChannel.close());
      }
      await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
      await A.player.waitForTimeout(2500); // a stray retry loop would open sockets here
      expect((await read(A.player, '__ws')).live).toBe(1);
      const opened = (await read(A.player, '__ws')).opened;
      expect(opened).toBeLessThanOrEqual(2);
      expect(await sentCount(A.player, 'rejoin-request')).toBe(0);
      await session.goto(sessionUrl);
      await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
      for (const p of [A, B]) await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
      await A.player.waitForTimeout(2000);
      expect(await sentCount(A.player, 'rejoin-request')).toBe(1);
      expect((await read(A.player, '__ws')).opened).toBe(opened);
      expect((await read(A.player, '__pc')).live).toBe(1);
      expect(await read(A.player, '__states')).not.toContain('session-ended');
      await expect(session.getByTestId('player-count')).toHaveText('2 players joined');

      expect(hostErrors).toEqual([]);
      expect(A.errors).toEqual([]);
      await hostContext.close();
      await A.context.close();
      await B.context.close();
    });
  }

  test('three players across two grace periods: A stays, B reloads, C is new; nobody gets another seat, C gets nothing before joining', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
    const ids = { Aria: await addSeat(session, 'Aria'), Brom: await addSeat(session, 'Brom'), Cael: await addSeat(session, 'Cael'), Dara: await addSeat(session, 'Dara') };
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const B = await joinedPlayer(browser, joinUrl, 'Brom');
    const sessionUrl = session.url();
    const newcomers = [];
    for (const [round, newcomer] of [
      [1, 'Cael'],
      [2, 'Dara'],
    ]) {
      session.once('dialog', (d) => d.accept());
      await session.goto('about:blank');
      await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
      await B.player.reload();
      await expect(state(B.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 20000 });
      const C = await openPlayer(browser, joinUrl);
      newcomers.push(C);
      await expect(state(C.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 20000 });
      await session.goto(sessionUrl);
      await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
      await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria', { timeout: 30000 });
      await expect(B.player.getByTestId('join-status')).toHaveText('Joined as Brom', { timeout: 30000 });
      expect((await seatRecord(A.player, joinUrl)).seatId).toBe(ids.Aria);
      expect((await seatRecord(B.player, joinUrl)).seatId).toBe(ids.Brom);
      await expect(state(C.player)).toHaveAttribute('data-state', 'ready-to-join', { timeout: 20000 });
      await C.player.waitForTimeout(1000);
      expect((await receivedTypes(C.player)).filter((t) => /surface-snapshot|asset-|chunk|map-ping|session-state/.test(t))).toEqual([]);
      expect(await chooseSeat(C.player, newcomer)).toBe(`Joined as ${newcomer}`);
      await expect(session.getByTestId('player-count')).toHaveText(`${round + 2} players joined`, { timeout: 15000 });
    }
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [A, B, ...newcomers]) await p.context.close();
  });

  test('End racing a reload: End wins; nothing to resume, no marker, players ended; after two reloads and reclaims the newest token and credential revive nothing', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dm(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    for (let i = 0; i < 2; i++) {
      await reloadSession(session);
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    }
    await expect.poll(async () => (await verifierOf(session, 's1'))?.credentialVerifier, { timeout: 10000 }).toBe(sha256Hex((await seatRecord(A.player, joinUrl)).credential));
    const { resumeToken } = await hostRecord(session);
    const lastSeat = await seatRecord(A.player, joinUrl);

    // End confirmed and the page reloaded in the same task: the teardown has only begun.
    await session.getByTestId('end-session').click();
    // The reload starts in the same task as End's handler, right after it (the dialog's close event).
    await session.evaluate(() => {
      document.querySelector('[data-testid="confirm-dialog"]').addEventListener('close', () => location.reload());
      document.querySelector('[data-testid="confirm-ok"]').click();
    });
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner', { timeout: 15000 });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    expect(await hostRecordText(session)).toBeNull();
    expect(await markerText(host)).toBeNull();
    expect((await panel(session)).recovery.hostResumeAttempts).toBe(0);
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    expect(await seatRecord(A.player, joinUrl)).toBeNull();
    expect(await tryResume(host, joinUrl, resumeToken)).not.toBe('RESUMED');

    // The newest credential, from a fresh tab: the room is over (tombstoned: host-left).
    const late = await openPlayer(browser, joinUrl, { record: { v: 1, ...lastSeat } });
    await expect(state(late.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 20000 });
    expect(await sentCount(late.player, 'rejoin-request')).toBe(0);
    // Reloads on either side recover nothing.
    await session.reload();
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    await A.player.reload();
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 20000 });
    expect(await read(A.player, '__states')).not.toContain('reconnecting');
    expect(await hostSockets(session)).toEqual(['register', 'resume', 'resume']);

    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
    await late.context.close();
  });

  test('a crashed owner (no pagehide): no marker, the room waits in grace, the queued second tab owns but recovers nothing and registers nothing', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    await context.addInitScript(recordHostSends);
    await context.addInitScript(instrumentHost);
    // A crash runs no pagehide handler: once window.__crash is set, the page's pagehide handlers don't run.
    await context.addInitScript(() => {
      const add = window.addEventListener;
      window.addEventListener = function (type, fn, ...rest) {
        if (type === 'pagehide' && typeof fn === 'function') {
          const handler = fn;
          fn = function (e) {
            if (!window.__crash) return handler.call(this, e);
          };
        }
        return add.call(this, type, fn, ...rest);
      };
    });
    const errors = [];
    const owner = await openSessionPage(context, errors);
    const joinUrl = await owner.getByTestId('join-link').textContent();
    await addSeat(owner, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const second = await context.newPage();
    await second.goto(`/live-share?relay=${RELAY}`);
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');

    // A crash: the page goes without its pagehide handler running (swallowed before the app's own).
    await owner.evaluate(() => (window.__crash = true));
    await owner.close({ runBeforeUnload: false });
    await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
    expect(await markerText(second)).toBeNull(); // pagehide never ran
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner', { timeout: 15000 });
    await expect(second.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    expect(await second.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).toBeNull();
    expect(await hostSockets(second)).toEqual([]);
    expect(JSON.stringify(await second.evaluate(() => ({ ...localStorage })))).not.toContain(roomOf(joinUrl));

    // The player stays waiting (the relay expires the room after its grace; tested with a short grace
    // in live-share-host-recovery.spec.js), never back to a join form of its own.
    await A.player.waitForTimeout(2000);
    await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting');
    expect(A.errors).toEqual([]);
    await context.close();
    await A.context.close();
  });

  test('a queued second tab across three owner reloads: it never owns, never registers, never reads the record; the marker is gone after each recovery', async ({ browser }) => {
    test.setTimeout(150000);
    const context = await browser.newContext();
    await context.addInitScript(instrumentHost);
    const errors = [];
    const owner = await openSessionPage(context, errors);
    const joinUrl = await owner.getByTestId('join-link').textContent();
    const second = await context.newPage();
    watchErrors(second, errors);
    await second.goto(`/live-share?relay=${RELAY}`);
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');
    for (let i = 0; i < 3; i++) {
      await reloadSession(owner);
      expect(await owner.getByTestId('join-link').textContent()).toBe(joinUrl);
      await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy', { timeout: 15000 });
      expect(await markerText(second)).toBeNull();
    }
    const seen = await second.evaluate(() => window.__owner);
    expect(seen).not.toContain('owner');
    expect(seen.filter((s) => s === 'recovering-elsewhere').length).toBeGreaterThanOrEqual(1);
    expect(seen.length).toBeLessThanOrEqual(1 + 2 * 3 + 1); // no lock churn: at most one step-aside per reload
    expect(await hostSockets(second)).toEqual([]);
    expect(await second.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).toBeNull();
    expect(await hostSockets(owner)).toEqual(['register', 'resume', 'resume', 'resume']);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a duplicated player tab after a host reload: the first reclaim wins, the loser stops with its record cleared, a stale credential from another client changes nothing', async ({ browser }) => {
    test.setTimeout(150000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
    const aria = await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const credA = (await seatRecord(A.player, joinUrl)).credential;
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect.poll(async () => (await seatRecord(A.player, joinUrl)).credential).not.toBe(credA);

    // The old credential A, from another client: refused; the holder is undisturbed.
    const stale = await openPlayer(browser, joinUrl, { record: { v: 1, seatId: aria, credential: credA, savedAt: Date.now() } });
    await expect(state(stale.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    expect(await seatRecord(stale.player, joinUrl)).toBeNull();
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected');

    // A duplicated tab with the CURRENT record B: one winner, the other stops (no ping-pong).
    const B = await seatRecord(A.player, joinUrl);
    const dup = await openPlayer(browser, joinUrl, { record: B });
    await expect(dup.player.getByTestId('join-status')).toHaveText('Joined as Aria', { timeout: 30000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    expect(await seatRecord(A.player, joinUrl)).toBeNull();
    await A.player.waitForTimeout(3000);
    expect(await sentCount(A.player, 'rejoin-request')).toBe(2); // one after the reload, one losing; none after
    await expect(state(dup.player)).toHaveAttribute('data-state', 'connected');
    // The loser's old channel can't ping: nothing reaches the winner.
    await A.player.evaluate(() => window.__lsPlayerChannel.readyState === 'open' && window.__lsPlayerChannel.send(JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 10, y: 10 })));
    await dup.player.waitForTimeout(1000);
    expect(await pingCount(dup.player)).toBe(0);
    // And the winner's credential survives one more host reload.
    await reloadSession(session);
    await expect(state(dup.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(dup.player.getByTestId('join-status')).toHaveText('Joined as Aria');

    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [A, stale, dup]) await p.context.close();
  });

  test('the host page reloads while the relay is unreachable: it retries inside the grace, resumes the same room when the network returns, and never registers a new room', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await session.evaluate(() => sessionStorage.setItem('__blockRelayUntil', String(Date.now() + 2500)));
    await reloadSession(session, { live: false });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'recovering', { timeout: 10000 });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
    expect(await session.getByTestId('join-link').textContent()).toBe(joinUrl);
    const kinds = await hostSockets(session);
    expect(kinds[0]).toBe('register');
    expect(kinds.slice(1).every((k) => k.startsWith('resume'))).toBe(true);
    expect(kinds.filter((k) => k === 'resume:blocked').length).toBeGreaterThanOrEqual(1);
    expect(kinds.filter((k) => k === 'resume').length).toBe(1);
    const d = await panel(session);
    expect(d.recovery.hostResumeSuccess).toBe(1);
    expect(d.recovery.hostResumeAttempts).toBe(kinds.length - 1);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    expect(hostErrors.filter((e) => !/WebSocket|ERR_CONNECTION_REFUSED/.test(e))).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('the player is offline (relay unreachable, link lost) after a host recovery: bounded attempts, the record kept, online reclaims; one socket, one peer link', async ({ browser }) => {
    test.setTimeout(150000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    const opened = (await read(A.player, '__ws')).opened;
    await A.player.evaluate(() => (window.__blockRelay = true));
    await dropLink(A.player);
    await expect(state(A.player)).toHaveAttribute('data-state', 'reconnecting', { timeout: 10000 });
    await A.player.waitForTimeout(6000);
    const attempts = (await read(A.player, '__ws')).opened - opened;
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(6); // backoff 0.5, 1, 2, 4 s: no busy loop
    expect(await seatRecord(A.player, joinUrl)).not.toBeNull();
    await A.player.evaluate(() => {
      window.__blockRelay = false;
      window.dispatchEvent(new Event('online'));
    });
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 20000 });
    await expect.poll(async () => (await read(A.player, '__ws')).live, { timeout: 10000 }).toBe(1);
    await expect.poll(async () => (await read(A.player, '__pc')).live, { timeout: 10000 }).toBe(1);
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('storage starts failing mid-session: the session runs, recovery is shown unavailable, the old record is gone, End still works; a reload then ends it rather than leaving an unrecoverable grace', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(session.getByTestId('recovery-note')).toBeHidden();
    await session.evaluate(() => (window.__failHostWrites = true));
    await addSeat(session, 'Brom'); // a change that must be saved
    await expect(session.getByTestId('recovery-note')).toBeVisible();
    expect(await hostRecordText(session)).toBeNull(); // the stale record is not left behind
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected');
    await reloadSession(session, { live: false });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    expect(await hostSockets(session)).toEqual(['register']);
    // End while storage fails (a new session): ends normally.
    await session.evaluate(() => (window.__failHostWrites = true));
    const joinUrl2 = await startRoom(session);
    await addSeat(session, 'Cael');
    const C = await joinedPlayer(browser, joinUrl2, 'Cael');
    await endSession(session);
    await expect(state(C.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
    await C.context.close();
  });

  test('the rotated token cannot be saved after a resume: the session stays live, recovery is shown unavailable, no old token is kept, and the next reload ends it without a resume loop', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const before = (await hostRecord(session)).resumeToken;
    await session.evaluate(() => sessionStorage.setItem('__failHostWrites', 'next'));
    await reloadSession(session);
    await expect(session.getByTestId('recovery-note')).toBeVisible();
    expect(await hostRecordText(session)).toBeNull(); // not the old, dead token
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    expect(await tryResume(A.player, joinUrl, before)).toBe(4403); // the old token is dead at the relay too
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
    await reloadSession(session, { live: false });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    expect(await hostSockets(session)).toEqual(['register', 'resume']);
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('a player whose seat record cannot be saved stays joined; a malformed, foreign or wrong-version player record is ignored and removed', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    const ctx = await browser.newContext();
    await ctx.addInitScript((prefix) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (String(k).startsWith(prefix)) throw new DOMException('quota', 'QuotaExceededError');
        return real.call(this, k, v);
      };
    }, SEAT_PREFIX);
    const p = await ctx.newPage();
    const errs = watchErrors(p);
    await p.goto(joinUrl);
    await expect(p.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await chooseSeat(p, 'Aria')).toBe('Joined as Aria');
    await expect(p.getByTestId('player')).toHaveAttribute('data-state', /connected|joined-loading/);
    expect(errs).toEqual([]);

    const key = SEAT_PREFIX + roomOf(joinUrl);
    for (const raw of ['{"v":1,', JSON.stringify({ v: 2, seatId: 's2', credential: 'c'.repeat(43), savedAt: 1 }), JSON.stringify({ v: 1, seatId: 's2', credential: 'short', savedAt: 1 })]) {
      const c = await browser.newContext();
      await c.addInitScript(([k, v]) => sessionStorage.setItem(k, v), [key, raw]);
      const q = await c.newPage();
      const e = watchErrors(q);
      await q.goto(joinUrl);
      await expect(q.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
      expect(await q.getByTestId('player').getAttribute('data-state')).toMatch(/ready-to-join|waiting-for-room/);
      expect(await q.locator('body').innerText()).not.toContain('c'.repeat(43));
      expect(await q.evaluate((k) => sessionStorage.getItem(k), key)).toBeNull(); // removed, not reused
      expect(e).toEqual([]);
      await c.close();
    }
    // A record for another room (a different key) is never used here.
    const other = await browser.newContext();
    await other.addInitScript((k) => sessionStorage.setItem(k, JSON.stringify({ v: 1, seatId: 's2', credential: 'd'.repeat(43), savedAt: Date.now() })), SEAT_PREFIX + 'Z'.repeat(22));
    const o = await other.newPage();
    await o.goto(joinUrl);
    await expect(o.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await expect(o.getByTestId('player')).toHaveAttribute('data-state', 'ready-to-join');
    // Joining here replaces it: one seat record per tab.
    expect(await chooseSeat(o, 'Brom')).toBe('Joined as Brom');
    expect(await o.evaluate((k) => sessionStorage.getItem(k), SEAT_PREFIX + 'Z'.repeat(22))).toBeNull();
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await ctx.close();
    await other.close();
  });

  test('host records that are expired or hold an impossible next seat are removed and never resumed', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(instrumentHost);
    const errors = [];
    const session = await openSessionPage(context, errors, { start: false });
    const base = { v: 1, roomId: 'R'.repeat(22), resumeToken: 'a'.repeat(43), graceMs: 60000, admissionState: { v: 1, nextSeat: 1, locked: false, passwordVerifier: null, seats: [] } };
    const cases = {
      'stale savedAt': { ...base, savedAt: Date.now() - 10 * 60000 },
      'impossible nextSeat': { ...base, savedAt: Date.now(), admissionState: { v: 1, nextSeat: 1, locked: false, passwordVerifier: null, seats: [{ id: 's4', name: 'Four', enabled: true, claim: null }] } },
      'malformed verifier': { ...base, savedAt: Date.now(), admissionState: { v: 1, nextSeat: 2, locked: false, passwordVerifier: null, seats: [{ id: 's1', name: 'One', enabled: true, claim: { credentialVerifier: 'XYZ' } }] } },
    };
    for (const [name, record] of Object.entries(cases)) {
      await session.evaluate(([k, v]) => sessionStorage.setItem(k, v), [HOST_KEY, JSON.stringify(record)]);
      await session.reload();
      await expect(session.getByTestId('host-status'), name).toHaveAttribute('data-state', 'recovery-failed');
      expect(await hostRecordText(session), name).toBeNull();
      expect(await session.locator('body').innerText()).not.toContain('a'.repeat(43));
    }
    expect(await hostSockets(session)).toEqual([]); // nothing registered, nothing resumed
    expect(errors).toEqual([]);
    await context.close();
  });

  test('password and lock churn across three reloads: the current password and lock are always restored, old passwords fail, reclaims bypass both, nothing in plaintext', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    for (const n of ['Aria', 'Brom', 'Cael', 'Dara', 'Eira']) await addSeat(session, n);
    await setRoomPassword(session, 'First Pass 1');
    const A = await joinedPlayer(browser, joinUrl, 'Aria', { password: 'First Pass 1' });
    await setRoomLocked(session, true);
    const stages = [
      { change: async () => {}, password: 'First Pass 1', locked: true, seat: 'Brom' },
      { change: async () => (await setRoomPassword(session, 'Second Pass 2'), await expect(session.locator('#ls-password-form')).toBeHidden(), await setRoomLocked(session, false)), password: 'Second Pass 2', old: 'First Pass 1', locked: false, seat: 'Cael' },
      { change: async () => (await removeRoomPassword(session), await setRoomLocked(session, true)), password: null, old: 'Second Pass 2', locked: true, seat: 'Dara' },
    ];
    const others = [];
    for (const stage of stages) {
      await stage.change();
      await reloadSession(session);
      await expect(session.getByTestId('password-status')).toHaveAttribute('data-required', String(stage.password !== null));
      await expect(session.getByTestId('lock-status')).toHaveAttribute('data-locked', String(stage.locked));
      await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria', { timeout: 30000 });
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
      const text = await hostRecordText(session);
      for (const pw of ['First Pass 1', 'Second Pass 2']) expect(text).not.toContain(pw);
      const N = await openPlayer(browser, joinUrl);
      others.push(N);
      await expect(N.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
      if (stage.locked) {
        await expect(N.player.getByTestId('join-note')).toHaveText("The room is locked. The DM isn't letting new players join right now.");
        await setRoomLocked(session, false);
      }
      if (stage.password === null) {
        await expect(N.player.getByTestId('join-password')).toBeHidden(); // no password asked for
        expect(await chooseSeat(N.player, stage.seat)).toBe(`Joined as ${stage.seat}`);
      } else {
        if (stage.old) expect(await chooseSeat(N.player, stage.seat, { password: stage.old })).toBe('That password is incorrect.');
        expect(await chooseSeat(N.player, stage.seat, { password: stage.password })).toBe(`Joined as ${stage.seat}`);
      }
      if (stage.locked) await setRoomLocked(session, true);
    }
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [A, ...others]) await p.context.close();
  });

  test('seat churn across reloads: every seat state, then reclaim, kick, reset, enable, disable, rename and add after a recovery, persists through the next reload', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
    const s = {};
    for (const n of ['Avail', 'Joined', 'Gone', 'Off', 'Rename']) s[n] = await addSeat(session, n);
    const J = await joinedPlayer(browser, joinUrl, 'Joined');
    const G = await joinedPlayer(browser, joinUrl, 'Gone');
    const R = await joinedPlayer(browser, joinUrl, 'Rename');
    await G.context.close();
    await seatAction(session, s.Off, 'disable');
    await renameSeat(session, s.Rename, 'Renamed');
    await reloadSession(session);
    await expect(state(J.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(state(R.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect.poll(() => seatStates(session), { timeout: 15000 }).toEqual([
      [s.Avail, 'Avail', 'available'],
      [s.Joined, 'Joined', 'claimed'],
      [s.Gone, 'Gone', 'claimed-disconnected'],
      [s.Off, 'Off', 'disabled'],
      [s.Rename, 'Renamed', 'claimed'],
    ]);
    // After the recovery: kick, reset, enable, disable, rename, add.
    await seatAction(session, s.Joined, 'kick');
    await expect(state(J.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    await seatAction(session, s.Gone, 'reset');
    await seatAction(session, s.Off, 'enable');
    await seatAction(session, s.Avail, 'disable');
    await renameSeat(session, s.Rename, 'Renamed Again');
    const added = await addSeat(session, 'Added');
    expect(added).toBe('s6');
    await reloadSession(session);
    await expect(state(R.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect.poll(() => seatStates(session), { timeout: 15000 }).toEqual([
      [s.Avail, 'Avail', 'disabled'],
      [s.Joined, 'Joined', 'available'],
      [s.Gone, 'Gone', 'available'],
      [s.Off, 'Off', 'available'],
      [s.Rename, 'Renamed Again', 'claimed'],
      [added, 'Added', 'available'],
    ]);
    expect(await addSeat(session, 'Next')).toBe('s7');
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [J, R]) await p.context.close();
  });

  test('saved vs draft across a host reload: unsaved moves, hiding and fog stay private; the republished map is the saved one; hidden token and fog hold through reconnect and two reloads', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dm(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    const saved = await hostSnapshot(host);
    const fogBefore = await playerBackgroundPixels(A.player, [SECRET]);
    for (const px of fogBefore.pixels[0]) expect(px[0] + px[1] + px[2]).toBeLessThan(24);
    // Unsaved: move the bard, hide it, add a fog shape.
    expect(await tokenMenu(host, { x: 125, y: 125 }, 'toggleVisible')).toContain('Visible to Players');
    await drag(host, { x: 125, y: 125 }, 70, 0);
    await host.locator('#fogCover').click();
    await host.locator('#addFogShape').click();
    await expect(host.getByTestId('save-map')).toHaveAttribute('data-state', 'dirty');
    const sentBefore = (await sentText(host)).length;

    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect.poll(async () => (await panel(session)).recovery.surfaceRepublishCount, { timeout: 15000 }).toBe(1);
    expect({ ...(await hostSnapshot(host)), revision: 0 }).toEqual({ ...saved, revision: 0 });
    await expect(host.getByTestId('save-map')).toHaveAttribute('data-state', 'dirty'); // no implicit save
    await expect(A.player.locator('[data-token-id="t_bard"]')).toHaveCount(1);
    await expect(A.player.locator('[data-token-id="t_lich"]')).toHaveCount(0);
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    const fogAfter = await playerBackgroundPixels(A.player, [SECRET]);
    expect(fogAfter).toEqual(fogBefore);

    // A player reconnect and a second reload: still the saved map, never the Lich.
    await dropLink(A.player);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    expect({ ...(await hostSnapshot(host)), revision: 0 }).toEqual({ ...saved, revision: 0 });
    const after = (await sentText(host)).slice(sentBefore).join('\n');
    expect(after).not.toMatch(/t_lich|Secret Lich|visibleToPlayers|"hp"/);
    const playerSide = JSON.stringify([await A.player.evaluate(() => window.__lsLog), await panel(A.player), await A.player.locator('body').innerText(), await A.player.evaluate(() => window.__sent)]);
    expect(playerSide).not.toMatch(/t_lich|Secret Lich/);
    expect(await A.player.locator(MAP).innerHTML()).not.toContain('t_lich');

    // Only a Save publishes the draft.
    await save(host);
    await expect.poll(async () => (await hostSnapshot(host)).tokens.map((t) => t.id), { timeout: 15000 }).toEqual([]);
    await expect(A.player.locator('[data-token-id="t_bard"]')).toHaveCount(0, { timeout: 15000 });
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('a large background under recovery: a host reload mid-transfer and after it, the player converges both times; object URLs stay bounded', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, host, session, hostErrors, joinUrl, mapUrl } = await dm(browser, { mapOptions: { width: 2400, height: 1800, noise: true } });
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    // A new large background, and the host page reloads while the player is still receiving it.
    const map2 = await makeMap(host, { width: 2400, height: 1800, noise: true });
    await importMap(host, map2, { tokens: [BARD] });
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 90000 });
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 90000 });
    const urls = await A.player.evaluate(() => ({ created: window.__lsUrls.created.size, revoked: window.__lsUrls.revoked.size }));
    expect(urls.created - urls.revoked).toBeLessThanOrEqual(3); // the current background (+ token art), not one per cycle
    const assets = (await panel(A.player)).assets;
    expect(JSON.stringify(assets)).not.toMatch(/"failed":[1-9]/);
    expect(mapUrl).toBeTruthy();
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  for (const how of ['a URL', 'Back']) {
    test(`Firefox's unload order (the relay socket closes with 1001 before pagehide): leaving and coming back by ${how} resumes the same room; the player waits and reclaims`, async ({ browser }) => {
      test.setTimeout(120000);
      const { hostContext, session, hostErrors, joinUrl } = await dm(browser, { map: false });
      const aria = await addSeat(session, 'Aria');
      const A = await joinedPlayer(browser, joinUrl, 'Aria');
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
      const sessionUrl = session.url();
      await session.evaluate(() => sessionStorage.setItem('__firefoxUnload', '1'));
      for (let round = 0; round < 2; round++) {
        const before = await hostRecord(session);
        session.once('dialog', (d) => d.accept());
        await session.goto('http://127.0.0.1:3100/'); // another site
        await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
        if (how === 'Back') await session.goBack();
        else await session.goto(sessionUrl);
        await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
        expect(await session.getByTestId('join-link').textContent()).toBe(joinUrl);
        expect((await hostRecord(session)).resumeToken).not.toBe(before.resumeToken);
        await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
        await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
        expect((await seatRecord(A.player, joinUrl)).seatId).toBe(aria);
      }
      expect(await hostSockets(session)).toEqual(['register', 'resume', 'resume']);
      expect(await read(A.player, '__states')).not.toContain('session-ended');
      expect(hostErrors).toEqual([]);
      expect(A.errors).toEqual([]);
      await hostContext.close();
      await A.context.close();
    });
  }

  test('pings across a host reload: none replayed, new ones work, a kicked player and a waiting player cannot ping, the DM Battle Map shows none', async ({ browser }) => {
    test.setTimeout(150000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dm(browser);
    const ids = { Aria: await addSeat(session, 'Aria'), Brom: await addSeat(session, 'Brom'), Cael: await addSeat(session, 'Cael') };
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const B = await joinedPlayer(browser, joinUrl, 'Brom');
    const C = await joinedPlayer(browser, joinUrl, 'Cael');
    await A.player.locator(MAP).scrollIntoViewIfNeeded();
    await A.player.locator(MAP).click();
    await expect.poll(() => pingCount(B.player), { timeout: 10000 }).toBe(1);
    const pingsReceived = async (p) => (await receivedTypes(p.player)).filter((t) => t === 'map-ping').length;
    await reloadSession(session);
    for (const p of [A, B, C]) await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    const countB = await pingsReceived(B);
    await B.player.waitForTimeout(1500);
    expect(await pingsReceived(B)).toBe(countB); // nothing replayed
    expect(await pingCount(B.player)).toBe(0);
    // Kick C; its channel (still open for a moment, or not) can't ping anyone.
    const cChannel = C.player.evaluate(() => window.__lsPlayerChannel);
    await cChannel;
    await seatAction(session, ids.Cael, 'kick');
    await C.player.evaluate(() => {
      const ch = window.__lsPlayerChannel;
      if (ch && ch.readyState === 'open') ch.send(JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 50, y: 50 }));
    });
    // A new player waiting to join can't either.
    const W = await openPlayer(browser, joinUrl);
    await expect(W.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await W.player.evaluate(() => window.__lsPlayerChannel.send(JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 60, y: 60 })));
    await B.player.waitForTimeout(1500);
    expect(await pingsReceived(B)).toBe(countB);
    // A new ping from A works for everyone admitted.
    await A.player.locator(MAP).click();
    await expect.poll(() => pingCount(B.player), { timeout: 10000 }).toBe(1);
    expect(await pingsReceived(W)).toBe(0);
    await expect(host.locator('.ls-ping')).toHaveCount(0);
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [A, B, C, W]) await p.context.close();
  });

  test('End releases everything session-scoped on the player: no relay socket, no peer connection, no object URL, no pending timers beyond the page', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dm(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await dropLink(A.player);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await endSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    await expect.poll(async () => (await read(A.player, '__ws')).live, { timeout: 10000 }).toBe(0);
    await expect.poll(async () => (await read(A.player, '__pc')).live, { timeout: 10000 }).toBe(0);
    const urls = await A.player.evaluate(() => [...window.__lsUrls.created].filter((u) => !window.__lsUrls.revoked.has(u)).length);
    expect(urls).toBe(0);
    await A.player.waitForTimeout(3000);
    expect((await A.player.evaluate(() => window.__timers.size))).toBeLessThanOrEqual(2);
    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });
});

// The relay's grace, shortened (its own relay): both sides of the deadline, end to end.
test.describe('Live Share recovery hardening: the grace deadline (7D)', () => {
  const GRACE_MS = 4000;
  let relay;
  let relayUrl;
  test.beforeAll(async () => {
    const { startRelay } = await import('../../relay/node-relay.mjs');
    const { RELAY_RECOVERY } = await import('../../relay/room-core.mjs');
    relay = await startRelay({
      port: 0,
      host: '127.0.0.1',
      recovery: { ...RELAY_RECOVERY, hostGraceMs: GRACE_MS, tombstoneMs: 60000 },
      turnEnv: {
        DEV_TURN_URLS: 'turn:127.0.0.1:3479?transport=udp',
        DEV_TURN_USERNAME: process.env.LIVE_SHARE_TEST_TURN_USERNAME,
        DEV_TURN_CREDENTIAL: process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL,
      },
    });
    relayUrl = `ws://127.0.0.1:${relay.port}`;
  });
  test.afterAll(async () => {
    if (relay) await relay.close();
  });

  test('back inside the grace (with time to spare, then near the deadline) resumes; after it, refused; the player is never left hanging', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    await context.addInitScript(instrumentHost);
    const errors = [];
    const session = await context.newPage();
    watchErrors(session, errors);
    const sessionUrl = `/live-share?relay=${relayUrl}`;
    await session.goto(sessionUrl);
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    const joinUrl = await startRoom(session);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    // Back near the deadline: away ~2.5 s of a 4 s grace (the relay decides; the unit tests pin the exact edge).
    for (const awayMs of [500, 2500]) {
      session.once('dialog', (d) => d.accept());
      await session.goto('about:blank');
      await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 5000 });
      await session.waitForTimeout(awayMs);
      await session.goto(sessionUrl);
      await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 15000 });
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    }
    const lastToken = (await hostRecord(session)).resumeToken;
    // Past the deadline: the player is told, the late page is refused and starts nothing.
    session.once('dialog', (d) => d.accept());
    await session.goto('about:blank');
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-expired', { timeout: GRACE_MS + 10000 });
    await session.goto(sessionUrl);
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'recovery-failed', { timeout: 20000 });
    expect(await hostRecordText(session)).toBeNull();
    const kinds = await hostSockets(session);
    expect(kinds.filter((k) => k.startsWith('register'))).toEqual(['register']);
    const code = await session.evaluate(
      ([relay, room, t]) =>
        new Promise((resolve) => {
          const ws = new WebSocket(`${relay}/rooms/${room}?role=host&resume=1`);
          ws.onopen = () => ws.send(JSON.stringify({ type: 'resume', token: t }));
          ws.onclose = (e) => resolve(e.code);
        }),
      [relayUrl, roomOf(joinUrl), lastToken]
    );
    expect([4403, 4410]).toContain(code);
    expect(await seatRecord(A.player, joinUrl)).toBeNull();
    expect(errors).toEqual([]);
    await context.close();
    await A.context.close();
  });

  test('the host page reloads while the relay is unreachable for longer than the grace: terminal failure, never a new room', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    await context.addInitScript(instrumentHost);
    const errors = [];
    const session = await context.newPage();
    watchErrors(session, errors);
    const sessionUrl = `/live-share?relay=${relayUrl}`;
    await session.goto(sessionUrl);
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    const joinUrl = await startRoom(session);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await session.evaluate((ms) => sessionStorage.setItem('__blockRelayUntil', String(Date.now() + ms)), GRACE_MS + 30000);
    session.once('dialog', (d) => d.accept());
    await session.reload();
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-expired', { timeout: GRACE_MS + 10000 });
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'recovery-failed', { timeout: GRACE_MS + 30000 });
    const kinds = await hostSockets(session);
    expect(kinds[0]).toBe('register');
    expect(kinds.slice(1).every((k) => k === 'resume:blocked')).toBe(true);
    expect(kinds.length - 1).toBeLessThanOrEqual(7); // bounded
    expect(await hostRecordText(session)).toBeNull();
    await session.waitForTimeout(3000);
    expect((await hostSockets(session)).length).toBe(kinds.length); // and it stopped
    expect(errors.filter((e) => !/WebSocket|ERR_CONNECTION_REFUSED/.test(e))).toEqual([]);
    await context.close();
    await A.context.close();
  });
});
