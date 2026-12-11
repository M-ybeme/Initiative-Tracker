// Live Share Milestone 8: integrated production-hardening scenarios on the real pages, real WebRTC and
// the local relay (direct host candidates, or the loopback TURN server with ?forceRelay=1).
//
//   1 / 2  three admitted players, the Battle Map with custom token art, pings: direct and forced TURN
//   max    the supported maximum (8 players) joins and gets the map; a kick and a disconnect leave nothing
//   5      an unadmitted peer floods malformed, oversized, binary, asset, ping and stale-credential
//          messages while healthy players keep getting saves and pings
//   9      explicit End while a large asset transfer is running
//   10     an unsaved private draft and DM view changes while the session page recovers: nothing is
//          published or recomposed but the saved map
//   3 / 4  a large background with the player's transport cut, or the DM's page reloaded, mid-transfer:
//          both converge on the hash-verified background
//   cycles player reconnect x10, and host refresh x5 with resume-token squatters on the relay: live
//          WebSockets, RTCPeerConnections, data channels, BroadcastChannels, intervals and object URLs
//          return to the same steady state after each cycle
//
// Scenario 6 (duplicated / stale player credentials), 7 (host resume-token attacks) and 8 (room churn,
// recovery-room expiry) are covered by live-share-recovery-hardening.spec.js, live-share-host-recovery.spec.js
// and the relay's unit / integration tests (M8 adds join-budget and resume-eviction cases there); the
// cycles test below also runs resume-token squatters against the real relay.
import { test, expect } from '@playwright/test';
import WebSocket from 'ws';
import {
  importMap,
  makeMap,
  makeTokenPng,
  save,
  screenOf,
  startRoom,
  joinSeat,
  addSeat,
  seatAction,
  endSession,
  watchErrors,
  recordHostSends,
  recordPlayerTraffic,
} from '../helpers/battlemap-live-share.js';
import { RELAY } from '../helpers/live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const BARD = { id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true };
const LICH = { id: 't_lich', name: 'Secret Lich', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 300, y: 300, w: 50, h: 50, rot: 0, visibleToPlayers: false };
const HOST_KEY = 'dmtoolbox.liveShare.hostRecovery.v1';

// ---- instrumentation (every page of every context) ------------------------------------------------

// Live session-scoped objects, by type: created and not yet closed.
function countResources() {
  const R = { ws: new Set(), pcs: new Set(), dcs: new Set(), bcs: new Set(), intervals: new Set(), urls: new Set() };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(...a) {
      super(...a);
      R.ws.add(this);
      this.addEventListener('close', () => R.ws.delete(this));
    }
  };
  const track = (c) => {
    R.dcs.add(c);
    c.addEventListener('close', () => R.dcs.delete(c));
  };
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends PC {
    constructor(...a) {
      super(...a);
      R.pcs.add(this);
      this.addEventListener('datachannel', (e) => track(e.channel));
    }
    createDataChannel(...a) {
      const c = super.createDataChannel(...a);
      track(c);
      return c;
    }
    close() {
      R.pcs.delete(this);
      return super.close();
    }
  };
  const BC = window.BroadcastChannel;
  window.BroadcastChannel = class extends BC {
    constructor(...a) {
      super(...a);
      R.bcs.add(this);
    }
    close() {
      R.bcs.delete(this);
      return super.close();
    }
  };
  const si = window.setInterval;
  const ci = window.clearInterval;
  window.setInterval = (...a) => {
    const id = si(...a);
    R.intervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    R.intervals.delete(id);
    return ci(id);
  };
  const cu = URL.createObjectURL.bind(URL);
  const ru = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (b) => {
    const u = cu(b);
    R.urls.add(u);
    return u;
  };
  URL.revokeObjectURL = (u) => {
    R.urls.delete(u);
    return ru(u);
  };
  // A closed connection whose close() the page never called still counts as closed.
  window.__counts = () => {
    for (const pc of R.pcs) if (pc.connectionState === 'closed') R.pcs.delete(pc);
    for (const c of R.dcs) if (c.readyState === 'closed') R.dcs.delete(c);
    for (const ws of R.ws) if (ws.readyState === 3) R.ws.delete(ws);
    return { ws: R.ws.size, pcs: R.pcs.size, dcs: R.dcs.size, bcs: R.bcs.size, intervals: R.intervals.size, urls: R.urls.size };
  };
}
const counts = (page) => page.evaluate(() => window.__counts());
const panel = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());
const state = (player) => player.getByTestId('player');
const playerRevision = async (player) => Number(await player.getByTestId('player-map').getAttribute('data-revision'));
const logTypes = (player) => player.evaluate(() => window.__lsLog.map((m) => m.type));
const rebuilds = (host) => host.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics().background.rebuilds);

// ---- the DM and players ----------------------------------------------------------------------------

// Test-only (8C): ignore the other side's host / server-reflexive / peer-reflexive candidates, as if no
// direct path between the two browsers worked. Counts what it dropped.
function dropDirectCandidates() {
  window.__droppedCandidates = 0;
  const add = RTCPeerConnection.prototype.addIceCandidate;
  RTCPeerConnection.prototype.addIceCandidate = function (candidate, ...rest) {
    const line = candidate && typeof candidate === 'object' ? candidate.candidate || '' : '';
    if (/ typ (host|srflx|prflx)( |$)/.test(line)) {
      window.__droppedCandidates += 1;
      return Promise.resolve();
    }
    return add.call(this, candidate, ...rest);
  };
}

async function openDm(browser, { forceRelay = false, initScripts = [] } = {}) {
  const hostContext = await browser.newContext();
  for (const script of initScripts) await hostContext.addInitScript(script);
  await hostContext.addInitScript(countResources);
  await hostContext.addInitScript(recordHostSends);
  const errors = [];
  const session = await hostContext.newPage();
  watchErrors(session, errors);
  await session.goto(`/live-share?relay=${RELAY}${forceRelay ? '&forceRelay=1' : ''}`);
  await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
  const joinUrl = await startRoom(session);
  const host = await hostContext.newPage();
  watchErrors(host, errors);
  await host.goto(`/battlemap?relay=${RELAY}`);
  await host.waitForFunction(() => window.BattleMapLiveShare);
  return { hostContext, session, host, joinUrl, errors };
}

async function openPlayer(browser, joinUrl, { initScripts = [] } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  for (const script of initScripts) await context.addInitScript(script);
  await context.addInitScript(countResources);
  await context.addInitScript(recordPlayerTraffic);
  const player = await context.newPage();
  const errors = watchErrors(player);
  await player.goto(joinUrl);
  await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 30000 });
  return { context, player, errors };
}

async function joinedPlayer(browser, joinUrl, name, options) {
  const p = await openPlayer(browser, joinUrl, options);
  await joinSeat(p.player, joinUrl, { name });
  return p;
}

async function shareMap(dm, { map = {}, tokens = [BARD, LICH], customArt = 0 } = {}) {
  const art = [];
  for (let i = 0; i < customArt; i++) art.push({ id: `t_art${i}`, name: `Art ${i}`, imgSrc: `data:image/png;base64,${(await makeTokenPng(dm.host)).toString('base64')}`, x: 200 + i * 60, y: 160, w: 50, h: 50, rot: 0, showLabel: true });
  await importMap(dm.host, await makeMap(dm.host, map), { tokens: [...tokens, ...art], fogShapes: [] });
  const committed = () => dm.session.evaluate(() => window.LiveShareSessionHost.committedSnapshot());
  await expect.poll(async () => (await committed())?.background?.assetId, { timeout: 120000 }).toMatch(/^[0-9a-f]{64}$/);
  return committed();
}

async function moveTokenAndSave(host, token, dx) {
  const at = await screenOf(host, token.x + 25, token.y + 25);
  await host.mouse.move(at.x, at.y);
  await host.mouse.down();
  await host.mouse.move(at.x + dx, at.y, { steps: 4 });
  await host.mouse.up();
  await save(host);
}

async function pingCenter(player) {
  const box = await player.getByTestId('player-map').boundingBox();
  await player.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

const pingsReceived = async (player) => (await panel(player)).pings.received;

// ---- scenarios ---------------------------------------------------------------------------------------

test.describe('Live Share Milestone 8: integrated hardening', () => {
  for (const forceRelay of [false, true]) {
    test(`scenario ${forceRelay ? 2 : 1}: three players, custom token art and pings over ${forceRelay ? 'forced TURN' : 'direct WebRTC'}; the hidden token never leaves the host`, async ({ browser }) => {
      test.setTimeout(180000);
      const dm = await openDm(browser, { forceRelay });
      const players = [];
      for (const name of ['Ana', 'Bo', 'Cy']) players.push(await joinedPlayer(browser, dm.joinUrl, name));
      const shared = await shareMap(dm, { customArt: 2 });
      expect(shared.tokens.map((t) => t.id)).not.toContain('t_lich');
      for (const { player } of players) {
        await expect(player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
        await expect.poll(async () => (await panel(player)).assets.cached, { timeout: 30000 }).toBe(2); // background + the one art image (both art tokens share it)
        const d = await panel(player);
        expect(d.assets).toMatchObject({ failed: 0, rejected: 0 });
        if (forceRelay) expect(d.peers.host.usingTurnRelay).toBe(true);
        expect(JSON.stringify(await player.evaluate(() => window.__lsLog))).not.toContain('t_lich');
      }
      // A ping from each player reaches all three.
      for (const { player } of players) await pingCenter(player);
      for (const { player } of players) await expect.poll(() => pingsReceived(player), { timeout: 15000 }).toBe(3);
      for (const { player, errors } of players) {
        expect(errors).toEqual([]);
        await player.context().close();
      }
      expect(dm.errors).toEqual([]);
      await dm.hostContext.close();
    });
  }

  test('supported maximum: 8 players join and get the map; a kicked and a disconnected player leave no link, sender or transfer behind', async ({ browser }) => {
    test.setTimeout(300000);
    const dm = await openDm(browser);
    await shareMap(dm, { map: { width: 1600, height: 1200, noise: true } });
    const players = [];
    for (let i = 0; i < 8; i++) players.push(await joinedPlayer(browser, dm.joinUrl, `P${i + 1}`));
    for (const { player } of players) await expect(player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 120000 });
    let d = await panel(dm.session);
    expect(d.players).toMatchObject({ links: 8, admitted: 8, waiting: 0 });
    expect(d.assets).toMatchObject({ peers: 8, activeTransfers: 0, queued: 0 });
    // A ninth connection is refused by the relay (room full), and nobody else notices.
    const ninth = await browser.newContext();
    const nine = await ninth.newPage();
    await nine.goto(dm.joinUrl);
    await expect(nine.getByTestId('player-status')).not.toHaveText('Connected to host', { timeout: 5000 });
    await ninth.close();
    // Kick one; close another's browser.
    const seats = await dm.session.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => r.dataset.seatId));
    await seatAction(dm.session, seats[0], 'kick');
    await expect(state(players[0].player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    await players[1].context.close();
    await expect.poll(async () => (await panel(dm.session)).players.links, { timeout: 30000 }).toBe(6);
    d = await panel(dm.session);
    expect(d.assets).toMatchObject({ peers: 6, activeTransfers: 0 });
    expect(d.snapshots.peers).toBe(6);
    await expect.poll(async () => (await counts(dm.session)).pcs, { timeout: 15000 }).toBe(6);
    expect((await counts(dm.session)).dcs).toBe(6);
    // The rest still get saves.
    const before = await playerRevision(players[2].player);
    await moveTokenAndSave(dm.host, BARD, 40);
    for (const { player } of players.slice(2)) await expect.poll(() => playerRevision(player), { timeout: 15000 }).toBeGreaterThan(before);
    for (const { player, errors } of players.slice(2)) {
      expect(errors).toEqual([]);
      await player.context().close();
    }
    await players[0].context.close();
    expect(dm.errors).toEqual([]);
    await dm.hostContext.close();
  });

  test('scenario 5: an unadmitted peer floods malformed, oversized, binary, asset, ping and stale-credential messages; healthy players keep playing', async ({ browser }) => {
    test.setTimeout(180000);
    const dm = await openDm(browser);
    const shared = await shareMap(dm, { map: { width: 1200, height: 900, noise: true } });
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    const B = await joinedPlayer(browser, dm.joinUrl, 'Bo');
    for (const { player } of [A, B]) await expect(player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const bad = await openPlayer(browser, dm.joinUrl); // connected, never admitted
    const seatId = await addSeat(dm.session, 'Spare');
    const flood = (args) =>
      bad.player.evaluate(async ({ assetId, seatId: seat }) => {
        const ch = window.__lsPlayerChannel;
        const msgs = [
          '{"v":1,"type":',
          'null',
          '[]',
          JSON.stringify({ v: 1, type: 'asset-request', assetIds: [assetId] }),
          JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 10, y: 10 }),
          JSON.stringify({ v: 1, type: 'rejoin-request', seatId: seat, credential: 'A'.repeat(43) }),
          JSON.stringify({ v: 1, type: 'join-request', seatId: 's999999' }),
          JSON.stringify({ v: 1, type: 'surface-snapshot', surface: 'battle-map', revision: 1e300, snapshot: {} }),
          JSON.stringify({ v: 1, type: 'leave', extra: 'x' }),
          JSON.stringify({ v: 0, type: 'hello', text: 'v0' }),
          'x'.repeat(250000), // over the 240 KiB message ceiling, under the channel's own limit
        ];
        for (let round = 0; round < 40; round++) {
          for (const m of msgs) ch.send(m);
          ch.send(new Uint8Array(1024).buffer);
          await new Promise((r) => setTimeout(r, 5));
        }
      }, args);
    const flooding = flood({ assetId: shared.background.assetId, seatId });
    // Meanwhile the healthy players get a save and each other's pings.
    const rev = await playerRevision(A.player);
    await moveTokenAndSave(dm.host, BARD, 50);
    for (const { player } of [A, B]) await expect.poll(() => playerRevision(player), { timeout: 15000 }).toBeGreaterThan(rev);
    await pingCenter(A.player);
    for (const { player } of [A, B]) await expect.poll(() => pingsReceived(player), { timeout: 15000 }).toBeGreaterThanOrEqual(1);
    await flooding;
    // send() only queues: wait until the whole flood has left the bad peer's channel (about 10 MB).
    await expect.poll(() => bad.player.evaluate(() => window.__lsPlayerChannel.bufferedAmount), { timeout: 30000 }).toBe(0);
    await expect.poll(async () => (await panel(dm.session)).players.messagesDropped, { timeout: 15000 }).toBeGreaterThan(0); // the inbound limit held
    const d = await panel(dm.session);
    expect(d.players).toMatchObject({ admitted: 2, waiting: 1 });
    expect(d.players.protocolErrors).toBeGreaterThan(0);
    expect(d.players.pings.accepted).toBe(1); // only Ana's
    // The bad peer got nothing but admission messages.
    expect(new Set(await logTypes(bad.player))).toEqual(new Set(['admission-state', 'join-result']));
    expect(d.assets.peers).toBe(2);
    expect(A.errors).toEqual([]);
    expect(B.errors).toEqual([]);
    expect(dm.errors).toEqual([]);
    for (const c of [A.context, B.context, bad.context, dm.hostContext]) await c.close();
  });

  test('scenario 9: explicit End during a large transfer stops it at once; nothing resumes and nothing is left on either side', async ({ browser }) => {
    test.setTimeout(240000);
    const dm = await openDm(browser);
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    await shareMap(dm, { map: { width: 4096, height: 4096, noise: true } });
    await expect.poll(async () => (await logTypes(A.player)).filter((t) => t === 'chunk').length, { timeout: 60000, intervals: [10] }).toBeGreaterThan(20);
    // The panel re-renders on events, so poll it rather than reading it once.
    await expect.poll(async () => (await panel(dm.session)).assets.activeTransfers, { timeout: 5000, intervals: [50] }).toBe(1);
    const t0 = Date.now();
    await endSession(dm.session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
    const endedAfterMs = Date.now() - t0;
    const d = await panel(dm.session);
    expect(d.assets).toMatchObject({ peers: 0, activeTransfers: 0, queued: 0 });
    await expect.poll(async () => counts(dm.session), { timeout: 15000 }).toMatchObject({ ws: 0, pcs: 0, dcs: 0 });
    const chunks = (await logTypes(A.player)).filter((t) => t === 'chunk').length;
    await A.player.waitForTimeout(1500); // nothing more arrives, nothing reconnects
    expect((await logTypes(A.player)).filter((t) => t === 'chunk').length).toBe(chunks);
    await expect.poll(async () => counts(A.player), { timeout: 15000 }).toMatchObject({ pcs: 0, dcs: 0, urls: 0 });
    expect(await A.player.getByTestId('map-assets').textContent()).not.toBe('Map image shown.');
    test.info().annotations.push({ type: 'M8 End during transfer', description: JSON.stringify({ endedAfterMs, chunksBeforeEnd: chunks }) });
    expect(A.errors).toEqual([]);
    expect(dm.errors).toEqual([]);
    await A.context.close();
    await dm.hostContext.close();
  });

  test('scenario 10: an unsaved private draft, pan/zoom, cursor moves and a ping during host recovery: nothing recomposed, only the saved map published', async ({ browser }) => {
    test.setTimeout(180000);
    const dm = await openDm(browser);
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    const shared = await shareMap(dm);
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const r0 = await rebuilds(dm.host);
    // A private draft: the Bard moved but not saved; the view panned and zoomed; the cursor wanders.
    const at = await screenOf(dm.host, BARD.x + 25, BARD.y + 25);
    await dm.host.mouse.move(at.x, at.y);
    await dm.host.mouse.down();
    await dm.host.mouse.move(at.x + 120, at.y + 80, { steps: 6 });
    await dm.host.mouse.up();
    await expect(dm.host.getByTestId('save-map')).toHaveAttribute('data-state', 'dirty');
    await dm.host.mouse.move(at.x + 300, at.y + 200);
    await dm.host.mouse.wheel(0, -300);
    await pingCenter(A.player);
    // The session page reloads (the DM refreshed it): recovery.
    dm.session.once('dialog', (d) => d.accept());
    await dm.session.reload();
    await expect(dm.session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 30000 });
    const after = await dm.session.evaluate(() => window.LiveShareSessionHost.committedSnapshot());
    expect(after.tokens).toEqual(shared.tokens); // the saved Bard, not the draft
    expect(after.background).toEqual(shared.background);
    expect(await rebuilds(dm.host)).toBe(r0);
    const bard = await A.player.evaluate(() => document.querySelector('[data-token-id="t_bard"] .ls-token-body').getAttribute('transform'));
    expect(bard).toMatch(new RegExp(`^translate\\(${BARD.x + 25} `));
    expect(JSON.stringify(await A.player.evaluate(() => window.__lsLog))).not.toContain('t_lich');
    expect(A.errors).toEqual([]);
    await A.context.close();
    await dm.hostContext.close();
  });

  for (const cut of ['player', 'host']) {
    test(`scenario ${cut === 'player' ? 3 : 4}: a large background with ${cut === 'player' ? "the player's transport cut" : "the DM's page reloaded"} mid-transfer converges on the verified background`, async ({ browser }) => {
      test.setTimeout(300000);
      const dm = await openDm(browser);
      const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
      const shared = await shareMap(dm, { map: { width: 4096, height: 4096, noise: true } });
      await expect.poll(async () => (await logTypes(A.player)).filter((t) => t === 'chunk').length, { timeout: 60000, intervals: [10] }).toBeGreaterThan(100);
      if (cut === 'player') await A.player.evaluate(() => window.__lsPlayerChannel.close());
      else {
        dm.session.once('dialog', (d) => d.accept());
        await dm.session.reload();
        await expect(dm.session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
      }
      await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 180000 });
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected');
      const d = await panel(A.player);
      expect(d.assets).toMatchObject({ failed: 0, rejected: 0, cached: 1 });
      expect(await A.player.locator('.ls-background-image').getAttribute('data-asset-id')).toBe(shared.background.assetId);
      await expect.poll(async () => counts(A.player), { timeout: 15000 }).toMatchObject({ pcs: 1, dcs: 1 });
      expect(A.errors).toEqual([]);
      await A.context.close();
      await dm.hostContext.close();
    });
  }

  test('cycles: player reconnect x10 and host refresh x5 (with resume squatters on the relay) return to the same steady state', async ({ browser }) => {
    test.setTimeout(420000);
    const dm = await openDm(browser);
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    await shareMap(dm);
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const steady = async () => {
      await expect.poll(async () => (await panel(dm.session)).players?.admitted, { timeout: 30000 }).toBe(1);
      await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 30000 });
      await expect.poll(async () => counts(A.player), { timeout: 20000 }).toMatchObject({ ws: 1, pcs: 1, dcs: 1, urls: 1 });
      await expect.poll(async () => counts(dm.session), { timeout: 20000 }).toMatchObject({ ws: 1, pcs: 1, dcs: 1 });
      return { player: await counts(A.player), session: await counts(dm.session), host: await counts(dm.host) };
    };
    const base = await steady();
    for (let i = 0; i < 10; i++) {
      await A.player.evaluate(() => window.__lsPlayerChannel.close());
      await expect(state(A.player)).toHaveAttribute('data-state', /reconnecting|recovering|host-reconnecting/, { timeout: 15000 }).catch(() => {});
      const now = await steady();
      expect(now.player).toEqual(base.player);
      expect(now.session).toEqual(base.session);
    }
    // Host refresh x5. Before each, 6 sockets open resume handshakes on the room and never send a
    // token (and one sends a wrong one): the relay evicts them; the real host still resumes every time.
    const room = new URLSearchParams(new URL(dm.joinUrl).hash.slice(1)).get('room');
    const squat = () =>
      Array.from({ length: 6 }, (_, k) => {
        const ws = new WebSocket(`${RELAY}/rooms/${room}?role=host&resume=1`);
        ws.on('error', () => {});
        if (k === 0) ws.on('open', () => ws.send(JSON.stringify({ type: 'resume', token: 'B'.repeat(43) })));
        return ws;
      });
    for (let i = 0; i < 5; i++) {
      const tokenBefore = await dm.session.evaluate((k) => sessionStorage.getItem(k), HOST_KEY);
      dm.session.once('dialog', (d) => d.accept());
      const reloading = dm.session.reload();
      const squatters = squat();
      await reloading;
      await expect(dm.session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
      expect(await dm.session.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).not.toBe(tokenBefore); // rotated
      const now = await steady();
      expect(now.player).toEqual(base.player);
      expect(now.session).toEqual(base.session);
      squatters.forEach((ws) => ws.terminate());
    }
    expect(await counts(dm.host)).toEqual(base.host); // the Battle Map tab never accumulated anything
    expect(A.errors).toEqual([]);
    expect(dm.errors.filter((e) => !/WebSocket|ERR_/.test(e))).toEqual([]);
    await A.context.close();
    await dm.hostContext.close();
  });

  test('8C: every new peer link gets fresh TURN credentials (host refresh included); credentials never reach diagnostics', async ({ browser }) => {
    test.setTimeout(120000);
    const dm = await openDm(browser, { forceRelay: true });
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    await shareMap(dm);
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const fetches = { player: 0, session: 0 };
    A.player.on('request', (r) => r.url().includes('/turn-credentials') && (fetches.player += 1));
    dm.hostContext.on('request', (r) => r.url().includes('/turn-credentials') && (fetches.session += 1));
    dm.session.once('dialog', (d) => d.accept());
    await dm.session.reload();
    await expect(dm.session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 30000 });
    // The player refreshed its credentials while the DM's page was away; the recovered host fetched its
    // own for the rejoining player's new link. Both still connect over TURN.
    expect(fetches.player).toBeGreaterThanOrEqual(1);
    expect(fetches.session).toBeGreaterThanOrEqual(1);
    const pd = await panel(A.player);
    expect(pd.turn.status).toBe('available');
    expect(Object.values(pd.peers).some((peer) => peer.usingTurnRelay)).toBe(true);
    const secret = process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL;
    expect(secret).toBeTruthy();
    for (const page of [A.player, dm.session]) expect(await page.getByTestId('diagnostics').textContent()).not.toContain(secret);
    expect(A.errors).toEqual([]);
    expect(dm.errors).toEqual([]);
    await A.context.close();
    await dm.hostContext.close();
  });

  test('8C: direct paths unreachable (host and srflx candidates dropped on both sides), normal ICE policy: TURN connects on its own', async ({ browser }) => {
    test.setTimeout(120000);
    // Test-only: neither browser learns the other's direct candidates, so only relay pairs can work.
    // The app keeps iceTransportPolicy "all" (no ?forceRelay): WebRTC's own ICE picks the relay.
    const dm = await openDm(browser, { initScripts: [dropDirectCandidates] });
    const t0 = Date.now();
    const A = await joinedPlayer(browser, dm.joinUrl, 'Ana', { initScripts: [dropDirectCandidates] });
    const connectedAfterMs = Date.now() - t0;
    await shareMap(dm);
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const pd = await panel(A.player);
    const peer = Object.values(pd.peers)[0];
    expect(peer).toMatchObject({ usingTurnRelay: true, dataChannelState: 'open', failure: null });
    expect(typeof peer.connectMs).toBe('number');
    expect(await A.player.evaluate(() => window.__droppedCandidates)).toBeGreaterThan(0);
    test.info().annotations.push({ type: 'M8 TURN fallback', description: JSON.stringify({ playerConnectMs: peer.connectMs, joinToConnectedMs: connectedAfterMs, local: peer.localCandidateType, remote: peer.remoteCandidateType }) });
    expect(A.errors).toEqual([]);
    expect(dm.errors).toEqual([]);
    await A.context.close();
    await dm.hostContext.close();
  });

  test('8C: a relay refusing TURN credentials (429 rate limit) still connects directly and says why', async ({ browser }) => {
    test.setTimeout(90000);
    const dm = await openDm(browser);
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    await context.route('**/turn-credentials', (route) => route.fulfill({ status: 429, headers: { 'retry-after': '60', 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"rate-limited"}' }));
    const player = await context.newPage();
    const errors = watchErrors(player);
    await player.goto(dm.joinUrl);
    await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 30000 });
    await joinSeat(player, dm.joinUrl, { name: 'Ana' });
    const d = await panel(player);
    expect(d.turn).toMatchObject({ configured: false, status: 'unavailable' });
    expect(d.turn.message).toMatch(/too many credential requests/);
    expect(Object.values(d.peers).some((peer) => peer.usingTurnRelay)).toBe(false);
    // Chromium logs every failed fetch itself; that line is the 429 we served, nothing from the app.
    expect(errors.filter((e) => !/status of 429 .*\/turn-credentials/.test(e))).toEqual([]);
    await context.close();
    await dm.hostContext.close();
  });

  // The test TURN server once killed every relayed link about 40 s in (node-turn defects, corrected in
  // tests/helpers/live-share-turn-server.js). An idle relayed link must outlive Chrome's ChannelBind
  // transaction timeout (~39.75 s) and its first permission/binding refreshes with no reconnect.
  test('TURN harness: an idle forced-TURN link stays up for more than 90 s on one transport', async ({ browser }) => {
    test.setTimeout(240000);
    const dm = await openDm(browser, { forceRelay: true });
    const { player, errors } = await joinedPlayer(browser, dm.joinUrl, 'Ana');
    await shareMap(dm, { tokens: [BARD] });
    await expect(player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 60000 });
    const before = await panel(player);
    expect(before.peers.host.usingTurnRelay).toBe(true);
    await player.waitForTimeout(95000);
    const after = await panel(player);
    expect(after.transportsOpened).toBe(before.transportsOpened);
    expect(after.recovery?.reconnectAttempts ?? 0).toBe(before.recovery?.reconnectAttempts ?? 0);
    expect(after.peers.host.usingTurnRelay).toBe(true);
    await expect(player.getByTestId('player-status')).toHaveText('Connected to host');
    // Still carrying traffic: a ping goes out and comes back.
    await pingCenter(player);
    await expect.poll(() => pingsReceived(player), { timeout: 15000 }).toBe(1);
    expect(errors).toEqual([]);
    expect(dm.errors).toEqual([]);
    await player.context().close();
    await dm.hostContext.close();
  });
});

