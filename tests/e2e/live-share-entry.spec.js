// Live Share 2.4.1: the Battle Map's Live Share panel. The Battle Map's "Live Share" button opens a
// panel holding the real Live Share page (live-share.html?embedded=1) in an iframe, so a DM runs the
// session without leaving the map. The embedded page is the session host exactly as in its own tab (Web
// Lock, room, players, recovery record); the Battle Map still only publishes over the surface boundary.
//
// Covered here: the cold start (no tab, nothing started), the host controls working embedded, the panel
// closed for over a minute with two players (nothing drops; pings still reach the DM), the DM ping
// through the DM's pan and zoom, a Battle Map reload taking the embedded session back, the Web Lock
// between the panel and a standalone /live-share, keyboard and focus, and phone / tablet / desktop
// layouts. DM pings in the two-tab topology are in live-share-map-ping.spec.js.
import { test, expect } from '@playwright/test';
import {
  HOST_PAGE,
  SESSION_PAGE,
  watchErrors,
  recordHostSends,
  recordPlayerTraffic,
  importMap,
  makeMap,
  save,
  startRoom,
  addSeat,
  joinSeat,
  seatRow,
  seatButton,
  seatAction,
  renameSeat,
  setRoomPassword,
  removeRoomPassword,
  setRoomLocked,
  endSession,
  chooseSeat,
} from '../helpers/battlemap-live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const TOKENS = [{ id: 't_hero', name: 'Hero', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0 }];
const MAP = '[data-testid="player-map"]';
const HOST_KEY = 'dmtoolbox.liveShare.hostRecovery.v1';

// Relay sockets a page (or frame) opened.
function countSockets() {
  window.__ws = 0;
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(...args) {
      super(...args);
      window.__ws += 1;
    }
  };
}

// The DM's browser profile with the Battle Map alone (no Live Share page open).
async function openDm(browser, { viewport = { width: 1280, height: 800 }, permissions = [] } = {}) {
  const context = await browser.newContext({ viewport, permissions });
  await context.addInitScript(recordHostSends);
  await context.addInitScript(countSockets);
  const errors = [];
  const bm = await context.newPage();
  watchErrors(bm, errors);
  await bm.goto(HOST_PAGE);
  await bm.waitForFunction(() => window.BattleMapLiveShare);
  return { context, bm, errors };
}

// The embedded Live Share page (a Playwright Frame: getByTestId, locator and evaluate, like a page).
const embeddedFrame = (bm) => bm.frames().find((f) => f.url().includes('embedded=1')) || null;
async function hostFrame(bm) {
  await expect.poll(() => !!embeddedFrame(bm), { timeout: 10000 }).toBe(true);
  const frame = embeddedFrame(bm);
  await expect(frame.getByTestId('owner-status')).not.toHaveAttribute('data-state', 'claiming', { timeout: 10000 });
  return frame;
}
const panelOpen = (bm) => bm.getByTestId('open-live-share').getAttribute('aria-expanded');
async function openPanel(bm) {
  if ((await panelOpen(bm)) !== 'true') await bm.getByTestId('open-live-share').click();
  await expect(bm.getByTestId('live-share-drawer')).toBeVisible();
  return hostFrame(bm);
}
async function closePanel(bm) {
  await bm.getByTestId('close-live-share').click();
  await expect(bm.getByTestId('live-share-drawer')).toBeHidden();
}

async function openPlayer(browser, joinUrl, name) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await context.addInitScript(recordPlayerTraffic);
  await context.addInitScript(countSockets);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto(joinUrl);
  await expect(page.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 20000 });
  if (name) {
    await joinSeat(page, joinUrl, { name });
    await expect(page.getByTestId('player')).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    await page.locator(MAP).scrollIntoViewIfNeeded();
  }
  return { context, page, errors };
}
const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
async function clickWorld(page, wx, wy) {
  await settle(page);
  const at = await page.evaluate(({ wx, wy }) => {
    const p = new DOMPoint(wx, wy).matrixTransform(document.querySelector('[data-testid="player-map"]').getScreenCTM());
    return { x: p.x, y: p.y };
  }, { wx, wy });
  await page.mouse.click(at.x, at.y);
}
const playerPings = (page) => page.locator(`${MAP} .ls-ping`).count();

// The pings the DM's Battle Map shows: their data, and where each dot is drawn, read back from the
// screen into world coordinates through the Battle Map's current view.
async function dmPings(bm) {
  await settle(bm);
  return bm.evaluate(() => {
    const ui = document.getElementById('uiLayer').getBoundingClientRect();
    const v = window.BattleMapLiveShare.getView();
    return [...document.querySelectorAll('[data-testid="dm-ping-overlay"] .ls-ping')].map((node) => {
      const r = node.querySelector('.ls-ping-dot').getBoundingClientRect();
      const cx = (r.left + r.width / 2 - ui.left) * (v.width / ui.width);
      const cy = (r.top + r.height / 2 - ui.top) * (v.height / ui.height);
      return { x: Number(node.dataset.x), y: Number(node.dataset.y), seat: node.dataset.seatId, label: node.querySelector('.ls-ping-label').textContent, drawn: { x: (cx - v.x) / v.scale, y: (cy - v.y) / v.scale } };
    });
  });
}
const dmPingCount = (bm) => bm.locator('[data-testid="dm-ping-overlay"] .ls-ping').count();
function expectAt(pings, x, y, tolerance = 1.5) {
  expect(pings.length).toBeGreaterThan(0);
  for (const p of pings) {
    expect(Math.abs(p.drawn.x - x), `drawn x ${p.drawn.x} vs ${x}`).toBeLessThan(tolerance);
    expect(Math.abs(p.drawn.y - y), `drawn y ${p.drawn.y} vs ${y}`).toBeLessThan(tolerance);
  }
}

// A DM with a saved map and the embedded session started; returns the join link.
async function dmLive(browser, options) {
  const dm = await openDm(browser, options);
  await importMap(dm.bm, await makeMap(dm.bm), { tokens: TOKENS });
  const frame = await openPanel(dm.bm);
  const joinUrl = await startRoom(frame);
  await expect(dm.bm.getByTestId('bm-live-share-status')).toHaveAttribute('data-state', 'active', { timeout: 15000 });
  return { ...dm, frame, joinUrl };
}

test.describe('Live Share panel on the Battle Map (2.4.1)', () => {
  test('cold start: the button opens the panel (no new tab), the embedded page is idle and starts nothing; Escape and Close return to the map', async ({ browser }) => {
    const { context, bm, errors } = await openDm(browser);
    let newPages = 0;
    context.on('page', () => (newPages += 1));
    const button = bm.getByRole('button', { name: 'Live Share: not running' });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toHaveAttribute('aria-controls', 'liveShareDrawer');
    await expect(bm.getByTestId('live-share-compact')).toHaveText('Not running');
    // Nothing of Live Share is loaded before the DM asks for it.
    await expect(bm.getByTestId('live-share-drawer')).toBeHidden();
    await expect(bm.locator('[data-testid="live-share-frame"]')).toHaveCount(0);
    await expect(bm.locator('#bm-live-share')).toHaveCount(0);

    // Keyboard: focus the button, Enter.
    await button.focus();
    await bm.keyboard.press('Enter');
    await expect(bm.getByTestId('live-share-drawer')).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(bm.getByTestId('close-live-share')).toBeFocused();
    const frame = await hostFrame(bm);
    await expect(frame.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    await expect(frame.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    await expect(frame.getByTestId('start-room')).toBeEnabled();
    await expect(frame.getByTestId('host-detail')).toContainText('Keep the Battle Map open while you play');
    // Embedded presentation: no page heading or Open Battle Map; the controls are all there.
    await expect(frame.locator('h1')).toBeHidden();
    await expect(frame.getByTestId('open-battlemap')).toBeHidden();
    expect(await frame.evaluate(() => [document.documentElement.classList.contains('ls-embedded'), window.name])).toEqual([true, '']);
    // Opening started nothing: no relay socket, no recovery record, no new tab.
    await bm.waitForTimeout(1000);
    expect(await frame.evaluate(() => window.__ws)).toBe(0);
    expect(await bm.evaluate(() => window.__ws)).toBe(0);
    expect(await bm.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).toBeNull();
    expect(newPages).toBe(0);
    expect(context.pages()).toHaveLength(1);

    // The embedded page is reachable with the keyboard: Tab from Close moves into it.
    await bm.keyboard.press('Tab');
    await expect.poll(() => bm.evaluate(() => document.activeElement && document.activeElement.dataset.testid)).toBe('live-share-frame');
    // Escape inside the page closes the panel and returns focus to the button.
    await frame.getByTestId('start-room').focus();
    await bm.keyboard.press('Escape');
    await expect(bm.getByTestId('live-share-drawer')).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
    // The frame is still there, unchanged; reopening reuses it.
    const src = await bm.locator('[data-testid="live-share-frame"]').getAttribute('src');
    await button.click();
    await expect(bm.locator('[data-testid="live-share-frame"]')).toHaveCount(1);
    expect(await bm.locator('[data-testid="live-share-frame"]').getAttribute('src')).toBe(src);
    expect(embeddedFrame(bm)).toBe(frame);
    await closePanel(bm);
    await expect(button).toBeFocused();
    // The button toggles too.
    await button.click();
    await expect(bm.getByTestId('live-share-drawer')).toBeVisible();
    await button.click();
    await expect(bm.getByTestId('live-share-drawer')).toBeHidden();
    // Closed, the panel can't be tabbed into.
    expect(await bm.getByTestId('live-share-drawer').evaluate((el) => el.inert)).toBe(true);

    // The Battle Map works as before: an edit and a save.
    await importMap(bm, await makeMap(bm), { tokens: TOKENS });
    await save(bm);
    await expect(bm.getByTestId('save-map')).not.toHaveAttribute('data-state', 'dirty');
    expect(await frame.evaluate(() => window.__ws)).toBe(0); // still nothing started
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the host controls work embedded: start, seats, link, password, lock, rename, kick, reset, disable, end', async ({ browser }) => {
    test.setTimeout(150000);
    const { context, bm, errors, frame, joinUrl } = await dmLive(browser, { permissions: ['clipboard-read', 'clipboard-write'] });
    await expect(bm.getByTestId('live-share-compact')).toHaveText('0 players · Sharing');
    // Copy and Reveal the join link.
    await frame.getByTestId('copy-link').click();
    await expect(frame.getByTestId('copy-status')).toHaveText('Join link copied.');
    expect(await frame.evaluate(() => navigator.clipboard.readText())).toBe(joinUrl);
    await frame.getByTestId('reveal-link').click();
    await expect(frame.getByTestId('join-link')).toBeVisible();
    // Seats and a player.
    const aria = await addSeat(frame, 'Aria');
    const bram = await addSeat(frame, 'Bram');
    const A = await openPlayer(browser, joinUrl);
    expect(await chooseSeat(A.page, 'Aria')).toBe('Joined as Aria');
    await expect(frame.getByTestId('player-count')).toHaveText('1 player joined');
    await expect(bm.getByTestId('live-share-compact')).toHaveText('1 player · Sharing');
    await expect(bm.getByTestId('open-live-share')).toHaveAttribute('aria-label', 'Live Share: 1 player · sharing');
    const B = await openPlayer(browser, joinUrl);
    expect(await chooseSeat(B.page, 'Bram')).toBe('Joined as Bram');
    await expect(bm.getByTestId('live-share-compact')).toHaveText('2 players · Sharing');
    // Password set, changed, removed.
    await setRoomPassword(frame, 'first-pw');
    await frame.getByTestId('set-password').click();
    await frame.getByTestId('room-password').fill('second-pw');
    await frame.getByTestId('save-password').click();
    await expect(frame.getByTestId('password-status')).toHaveText('Required');
    await removeRoomPassword(frame);
    // Lock and unlock.
    await setRoomLocked(frame, true);
    await expect(frame.getByTestId('lock-status')).toHaveText('Locked: new players cannot join. Players already in the session stay connected.');
    await setRoomLocked(frame, false);
    // Rename, kick and reset (each confirmed in the embedded page's own dialog), disable.
    await renameSeat(frame, aria, 'Aria the Bold');
    await expect(seatRow(frame, 'Aria the Bold')).toHaveCount(1);
    await seatAction(frame, aria, 'kick');
    await expect(A.page.getByTestId('player')).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
    await seatAction(frame, bram, 'reset');
    await expect(B.page.getByTestId('player')).not.toHaveAttribute('data-state', 'connected', { timeout: 10000 });
    await expect(frame.getByTestId('player-count')).toHaveText('No players yet');
    await expect(bm.getByTestId('live-share-compact')).toHaveText('0 players · Sharing');
    await seatAction(frame, aria, 'disable');
    await expect(seatButton(frame, aria, 'enable')).toBeVisible();
    // End Session behaves as on its own page.
    await endSession(frame);
    await expect(bm.getByTestId('live-share-compact')).toHaveText('Not running', { timeout: 10000 });
    expect(await bm.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).toBeNull();
    expect(errors).toEqual([]);
    expect(A.errors).toEqual([]);
    expect(B.errors).toEqual([]);
    for (const p of [A, B]) await p.context.close();
    await context.close();
  });

  test('central: closed for over a minute with two players, nothing drops; pings still reach the DM map; reopening shows the same session', async ({ browser }) => {
    test.setTimeout(240000);
    const { context, bm, errors, frame, joinUrl } = await dmLive(browser);
    const A = await openPlayer(browser, joinUrl, 'Aria');
    const B = await openPlayer(browser, joinUrl, 'Bram');
    for (const p of [A, B]) await expect.poll(() => p.page.locator('.ls-background-image').count(), { timeout: 15000 }).toBe(1);
    await expect(frame.getByTestId('player-count')).toHaveText('2 players joined');
    const seats = await frame.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.dataset.state]));
    const room = await frame.getByTestId('join-link').textContent();
    const hostSockets = await frame.evaluate(() => window.__ws);
    const playerSockets = [await A.page.evaluate(() => window.__ws), await B.page.evaluate(() => window.__ws)];

    await closePanel(bm);
    await expect(bm.getByTestId('live-share-compact')).toHaveText('2 players · Sharing');
    // The embedded page's timers keep their pace while closed (measured inside it).
    await frame.evaluate(() => {
      window.__ticks = [];
      window.__tickTimer = setInterval(() => window.__ticks.push(performance.now()), 1000);
    });

    // Closed: A pings, the DM's map shows Aria there; B pings elsewhere, the DM sees Bram there.
    await clickWorld(A.page, 400, 300);
    await expect.poll(async () => (await dmPings(bm)).map((p) => p.label), { timeout: 5000 }).toEqual(['Aria']);
    expectAt(await dmPings(bm), 400, 300);
    for (const p of [A, B]) await expect.poll(() => playerPings(p.page), { timeout: 5000 }).toBe(1);
    await expect.poll(() => dmPingCount(bm), { timeout: 6000 }).toBe(0);
    await clickWorld(B.page, 600, 150);
    await expect.poll(async () => (await dmPings(bm)).map((p) => [p.label, p.seat]), { timeout: 5000 }).toEqual([['Bram', seats[1][0]]]);
    expectAt(await dmPings(bm), 600, 150);

    // Over a minute, closed.
    await bm.waitForTimeout(62000);
    const ticks = await frame.evaluate(() => {
      clearInterval(window.__tickTimer);
      const gaps = window.__ticks.slice(1).map((t, i) => t - window.__ticks[i]);
      return { n: window.__ticks.length, maxGap: Math.max(...gaps) };
    });
    expect(ticks.n).toBeGreaterThanOrEqual(60);
    expect(ticks.maxGap).toBeLessThan(2500);
    // Same room, both players still in, no reconnect anywhere, map still shared.
    for (const p of [A, B]) await expect(p.page.getByTestId('player')).toHaveAttribute('data-state', 'connected');
    expect([await A.page.evaluate(() => window.__ws), await B.page.evaluate(() => window.__ws)]).toEqual(playerSockets);
    expect(await frame.evaluate(() => window.__ws)).toBe(hostSockets);
    await expect(frame.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
    const diag = JSON.parse(await frame.getByTestId('diagnostics').textContent());
    expect(diag.signaling).toBe('ready');
    expect(diag.players).toMatchObject({ admitted: 2 });
    for (const p of [A, B]) expect(await p.page.locator('.ls-background-image').count()).toBe(1);
    // The surface boundary still works: a save while closed reaches both players.
    const rev = Number(await A.page.locator(MAP).getAttribute('data-revision'));
    await importMap(bm, await makeMap(bm), { tokens: [{ ...TOKENS[0], x: 300 }] });
    await save(bm);
    for (const p of [A, B]) await expect.poll(async () => Number(await p.page.locator(MAP).getAttribute('data-revision')), { timeout: 15000 }).toBeGreaterThan(rev);
    // A ping after the minute still reaches the DM.
    await clickWorld(A.page, 200, 200);
    await expect.poll(async () => (await dmPings(bm)).map((p) => p.label), { timeout: 5000 }).toEqual(['Aria']);

    // Reopened: the same session, seats and link.
    const reopened = await openPanel(bm);
    expect(reopened).toBe(frame);
    await expect(frame.getByTestId('player-count')).toHaveText('2 players joined');
    expect(await frame.getByTestId('join-link').textContent()).toBe(room);
    expect(await frame.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.dataset.state]))).toEqual(seats);

    // With the panel open, a ping is drawn on the map beside it and catches no click.
    await expect.poll(() => dmPingCount(bm), { timeout: 6000 }).toBe(0);
    await clickWorld(B.page, 150, 450);
    await expect.poll(() => dmPingCount(bm), { timeout: 5000 }).toBe(1);
    const hit = await bm.evaluate(() => {
      const r = document.querySelector('[data-testid="dm-ping-overlay"] .ls-ping .ls-ping-dot').getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el && (el.id || el.tagName);
    });
    expect(hit).toBe('uiLayer');

    expect(errors).toEqual([]);
    for (const p of [A, B]) expect(p.errors).toEqual([]);
    for (const p of [A, B]) await p.context.close();
    await context.close();
  });

  test('the DM ping stays on its map point through the DM zoom and a window resize, then expires', async ({ browser }) => {
    test.setTimeout(120000);
    const { context, bm, errors, joinUrl } = await dmLive(browser);
    const A = await openPlayer(browser, joinUrl, 'Aria');
    await closePanel(bm);
    // A different DM view, then a ping.
    const ui = await bm.locator('#uiLayer').boundingBox();
    await bm.mouse.move(ui.x + ui.width * 0.4, ui.y + ui.height * 0.4);
    await bm.mouse.wheel(0, -300);
    await clickWorld(A.page, 400, 300);
    await expect.poll(() => dmPingCount(bm), { timeout: 5000 }).toBe(1);
    const before = await bm.evaluate(() => window.BattleMapLiveShare.getView());
    expectAt(await dmPings(bm), 400, 300);
    // Zoom and resize while it is shown: still on the same world point.
    await bm.mouse.wheel(0, 400);
    await bm.setViewportSize({ width: 1100, height: 760 });
    await expect.poll(() => bm.evaluate(() => window.BattleMapLiveShare.getView().scale)).not.toBe(before.scale);
    // The resize reaches the map a frame or two later (ResizeObserver); the ping follows it there.
    await expect.poll(async () => (await dmPings(bm)).map((p) => [Math.round(p.drawn.x), Math.round(p.drawn.y)]), { timeout: 3000 }).toEqual([[400, 300]]);
    expectAt(await dmPings(bm), 400, 300);
    // It is gone after about three seconds; nothing to save.
    await expect.poll(() => dmPingCount(bm), { timeout: 6000 }).toBe(0);
    await expect(bm.getByTestId('save-map')).not.toHaveAttribute('data-state', /dirty|saving/);
    expect(errors).toEqual([]);
    await A.context.close();
    await context.close();
  });

  test('a Battle Map reload takes the embedded session back: same room, seats, password and lock; the player reclaims; the map republishes; no old ping returns', async ({ browser }) => {
    test.setTimeout(180000);
    const { context, bm, errors, frame, joinUrl } = await dmLive(browser);
    await addSeat(frame, 'Spare');
    const A = await openPlayer(browser, joinUrl, 'Aria');
    await expect.poll(() => A.page.locator('.ls-background-image').count(), { timeout: 15000 }).toBe(1);
    await setRoomPassword(frame, 'table-pw');
    await setRoomLocked(frame, true);
    const seats = await frame.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.querySelector('[data-testid="seat-label"]').textContent]));
    await clickWorld(A.page, 400, 300);
    await expect.poll(() => dmPingCount(bm), { timeout: 5000 }).toBe(1);
    await expect.poll(() => dmPingCount(bm), { timeout: 6000 }).toBe(0);
    expect(await bm.evaluate((k) => sessionStorage.getItem(k) !== null, HOST_KEY)).toBe(true);

    // Reload the Battle Map (the embedded page may ask first while a session runs: leave).
    bm.on('dialog', (d) => d.accept());
    await bm.reload();
    await bm.waitForFunction(() => window.BattleMapLiveShare);
    // The panel stays closed, but its page is back at once and takes the same room back.
    await expect(bm.getByTestId('open-live-share')).toHaveAttribute('aria-expanded', 'false');
    const back = await hostFrame(bm);
    await expect(back.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
    expect(await back.getByTestId('join-link').textContent()).toBe(joinUrl);
    await expect(back.getByTestId('password-status')).toHaveAttribute('data-required', 'true');
    await expect(back.getByTestId('lock-status')).toHaveAttribute('data-locked', 'true');
    expect(await back.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.querySelector('[data-testid="seat-label"]').textContent]))).toEqual(seats);
    // The player takes the seat back by itself; the Battle Map's saved map is offered again.
    await expect(A.page.getByTestId('player')).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(back.getByTestId('player-count')).toHaveText('1 player joined', { timeout: 15000 });
    await expect(bm.getByTestId('live-share-compact')).toHaveText('1 player · Sharing', { timeout: 15000 });
    await expect.poll(() => back.evaluate(() => window.LiveShareSessionHost.committedSnapshot() !== null), { timeout: 15000 }).toBe(true);
    expect(await A.page.locator('.ls-background-image').count()).toBe(1);
    // No old ping comes back, on either side; a new one works.
    await bm.waitForTimeout(1000);
    expect(await dmPingCount(bm)).toBe(0);
    expect(await playerPings(A.page)).toBe(0);
    await clickWorld(A.page, 250, 250);
    await expect.poll(async () => (await dmPings(bm)).map((p) => p.label), { timeout: 5000 }).toEqual(['Aria']);
    // The panel opens on the recovered session.
    expect(await openPanel(bm)).toBe(back);
    await expect(back.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
    expect(errors).toEqual([]);
    expect(A.errors).toEqual([]);
    await A.context.close();
    await context.close();
  });

  test('one host per browser: a standalone /live-share keeps the session and the panel defers; the panel keeps it and a standalone page defers', async ({ browser }) => {
    test.setTimeout(120000);
    // A: the standalone page owns a live session; the Battle Map's panel shows the busy state.
    {
      const { context, bm, errors } = await openDm(browser);
      const standalone = await context.newPage();
      watchErrors(standalone, errors);
      await standalone.goto(SESSION_PAGE);
      await expect(standalone.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
      await startRoom(standalone);
      const frame = await openPanel(bm);
      await expect(frame.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');
      await expect(frame.getByTestId('owner-status')).toContainText('This panel takes over by itself if you close the other one.');
      await expect(frame.getByTestId('start-room')).toBeDisabled();
      expect(await frame.evaluate(() => window.__ws)).toBe(0); // no second room
      // The Battle Map still publishes to the standalone page.
      await expect(bm.getByTestId('bm-live-share-status')).not.toHaveAttribute('data-state', 'not-running', { timeout: 15000 });
      await expect(standalone.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
      expect(errors).toEqual([]);
      await context.close();
    }
    // B: the panel owns a live session; a standalone page opened by hand defers.
    {
      const { context, errors, frame, joinUrl } = await dmLive(browser);
      const standalone = await context.newPage();
      watchErrors(standalone, errors);
      await standalone.goto(SESSION_PAGE);
      await expect(standalone.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');
      await expect(standalone.getByTestId('start-room')).toBeDisabled();
      expect(await standalone.evaluate(() => window.__ws)).toBe(0);
      await expect(frame.getByTestId('host-status')).toHaveAttribute('data-state', 'live');
      expect(await frame.getByTestId('join-link').textContent()).toBe(joinUrl);
      expect(errors).toEqual([]);
      await context.close();
    }
  });

  for (const [name, viewport] of [
    ['phone', { width: 375, height: 800 }],
    ['tablet', { width: 768, height: 1024 }],
    ['desktop', { width: 1280, height: 800 }],
  ]) {
    test(`${name} layout (${viewport.width} px): the button, the panel and its Close are reachable, nothing overflows, and the map is back at once`, async ({ browser }) => {
      const { context, bm, errors } = await openDm(browser, { viewport });
      const button = bm.getByTestId('open-live-share');
      await expect(button).toBeInViewport();
      const box = await button.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(32);
      await button.click();
      const drawer = bm.getByTestId('live-share-drawer');
      await expect(drawer).toBeVisible();
      await expect(bm.getByTestId('close-live-share')).toBeInViewport();
      const frame = await hostFrame(bm);
      await expect(frame.getByTestId('start-room')).toBeVisible();
      // Settled (it slides in for 0.2 s).
      await expect.poll(() => drawer.evaluate((el) => getComputedStyle(el).transform), { timeout: 3000 }).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
      const d = await drawer.boundingBox();
      expect(d.x).toBeGreaterThanOrEqual(-1);
      expect(d.x + d.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(d.y + d.height).toBeLessThanOrEqual(viewport.height + 1);
      if (viewport.width >= 768) {
        expect(d.width).toBeLessThanOrEqual(441); // a side panel: the map stays beside it
        // ...and beside it, not under it: the toolbar's Live Share and Save buttons, and the map, stay
        // uncovered and usable while the panel is open (the page makes room once the map has re-fitted).
        const uncovered = (id) => bm.evaluate((sel) => {
          const el = document.querySelector(sel);
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }, id);
        for (const sel of ['[data-testid="open-live-share"]', '[data-testid="save-map"]', '#uiLayer']) {
          await expect.poll(() => uncovered(sel), { message: `${sel} uncovered with the panel open`, timeout: 3000 }).toBe(true);
        }
        const ui = await bm.locator('#uiLayer').boundingBox();
        expect(ui.x + ui.width).toBeLessThanOrEqual(d.x + 1);
        await button.click(); // the button closes it too
        await expect(drawer).toBeHidden();
        await button.click();
        await expect(drawer).toBeVisible();
      }
      const overflow = () => bm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(await overflow()).toBeLessThanOrEqual(0);
      expect(await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await bm.getByTestId('close-live-share').click();
      await expect(drawer).toBeHidden();
      await expect(drawer).not.toBeInViewport();
      expect(await overflow()).toBeLessThanOrEqual(0);
      // The map is uncovered again: a point on it is the map itself.
      await bm.locator('#uiLayer').scrollIntoViewIfNeeded();
      const ui = await bm.locator('#uiLayer').boundingBox();
      const top = await bm.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x: ui.x + ui.width / 2, y: ui.y + Math.min(ui.height / 2, 120) });
      expect(top).toBe('uiLayer');
      expect(errors).toEqual([]);
      await context.close();
    });
  }
});
