// Live Share Milestone 6: player map pings, in the product topology. The DM's session page (owning the
// room and every connection) and Battle Map (publishing its saved map) in one browser profile;
// players (liveshare-dev.html) in their own contexts, through the local relay. Players ping with real
// clicks and touches on their map; hostile messages go straight down a player's data channel.
import { test, expect } from '@playwright/test';
import {
  watchErrors,
  recordPlayerTraffic,
  hostSnapshot,
  sentText,
  sentSnapshots,
  sentMetas,
  makeMap,
  importMap,
  openHost,
  openBattleMap,
  startRoom,
  sessionOf,
  joinSeat,
  seatRow,
  seatAction,
  setRoomLocked,
  setRoomPassword,
  removeRoomPassword,
  chooseSeat,
  endSession,
  diagnostics,
  playerState,
} from '../helpers/battlemap-live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const MAP = '[data-testid="player-map"]';
const TOKENS = [{ id: 't_hero', name: 'Hero', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0 }];

// A player page that records what it sends (its own data channel) and keeps its channel reachable.
async function openPlayer(browser, joinUrl, { viewport = { width: 1000, height: 900 }, name, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch });
  await context.addInitScript(recordPlayerTraffic);
  await context.addInitScript(() => {
    const send = RTCDataChannel.prototype.send;
    window.__playerSent = [];
    RTCDataChannel.prototype.send = function (data) {
      window.__playerSent.push(typeof data === 'string' ? data : `binary:${data.byteLength}`);
      return send.call(this, data);
    };
  });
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
// The client (CSS px) point of a world point in this player's current view.
async function clientOf(page, wx, wy) {
  await settle(page);
  return page.evaluate(({ wx, wy }) => {
    const p = new DOMPoint(wx, wy).matrixTransform(document.querySelector('[data-testid="player-map"]').getScreenCTM());
    return { x: p.x, y: p.y };
  }, { wx, wy });
}
const clickWorld = async (page, wx, wy) => {
  const at = await clientOf(page, wx, wy);
  await page.mouse.click(at.x, at.y);
};
// The pings a player shows: their event data, and where each one's centre is drawn, read back from the
// screen into world coordinates through the map's current transform.
async function shownPings(page) {
  await settle(page);
  return page.evaluate(() => {
    const svg = document.querySelector('[data-testid="player-map"]');
    const inverse = svg.getScreenCTM().inverse();
    return [...svg.querySelectorAll('.ls-ping')].map((node) => {
      const r = node.querySelector('.ls-ping-dot').getBoundingClientRect();
      const drawn = new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(inverse);
      return { id: Number(node.dataset.pingId), x: Number(node.dataset.x), y: Number(node.dataset.y), seat: node.dataset.seatId, label: node.querySelector('.ls-ping-label').textContent, drawn: { x: drawn.x, y: drawn.y }, onTop: svg.lastChild.contains(node) };
    });
  });
}
const pingCount = (page) => page.locator(`${MAP} .ls-ping`).count();
// The map-ping requests a player sent (well-formed JSON only: a test's deliberately broken text is skipped).
const pingRequests = (page) =>
  page.evaluate(() =>
    window.__playerSent
      .filter((m) => typeof m === 'string' && m.includes('"map-ping"'))
      .flatMap((m) => {
        try {
          return [JSON.parse(m)];
        } catch {
          return [];
        }
      })
  );
const playerDiag = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());
const hostPings = async (host) => (await diagnostics(host)).players.pings;
const pingsReceived = (page) => page.evaluate(() => window.__lsLog.filter((m) => m.type === 'map-ping').length);
// Raw text straight down a player's data channel, bypassing its page.
const sendRaw = (page, messages) => page.evaluate((messages) => messages.forEach((m) => window.__lsPlayerChannel.send(typeof m === 'string' ? m : JSON.stringify(m))), messages);
const viewBox = (page) => page.locator(MAP).getAttribute('viewBox');

function expectAnchored(pings, x, y, tolerance = 1) {
  for (const p of pings) {
    expect(Math.abs(p.drawn.x - x), `drawn x ${p.drawn.x} vs ${x}`).toBeLessThan(tolerance);
    expect(Math.abs(p.drawn.y - y), `drawn y ${p.drawn.y} vs ${y}`).toBeLessThan(tolerance);
    expect(p.onTop).toBe(true);
  }
}

// 2.4.1: every ping the DM's Battle Map draws, in order (seat name, world point), whenever it appears.
function logDmPings() {
  window.__dmPings = [];
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n.nodeType === 1 && n.classList.contains('ls-ping') && n.closest('[data-testid="dm-ping-overlay"]')) {
            window.__dmPings.push({ label: n.querySelector('.ls-ping-label').textContent, seat: n.dataset.seatId, x: Number(n.dataset.x), y: Number(n.dataset.y) });
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
}
const dmLog = (host) => host.evaluate(() => window.__dmPings);
const dmShown = (host) => host.locator('[data-testid="dm-ping-overlay"] .ls-ping').count();
// Where the DM's Battle Map draws each ping's dot, in world coordinates through its current view.
async function dmDrawn(host) {
  await settle(host);
  return host.evaluate(() => {
    const ui = document.getElementById('uiLayer').getBoundingClientRect();
    const v = window.BattleMapLiveShare.getView();
    return [...document.querySelectorAll('[data-testid="dm-ping-overlay"] .ls-ping')].map((node) => {
      const r = node.querySelector('.ls-ping-dot').getBoundingClientRect();
      const cx = (r.left + r.width / 2 - ui.left) * (v.width / ui.width);
      const cy = (r.top + r.height / 2 - ui.top) * (v.height / ui.height);
      return { label: node.querySelector('.ls-ping-label').textContent, seat: node.dataset.seatId, drawn: { x: (cx - v.x) / v.scale, y: (cy - v.y) / v.scale } };
    });
  });
}

// The DM's session and Battle Map with a saved 800 x 600 map, and the room's join link.
async function room(browser) {
  const { hostContext, host, hostErrors, session } = await openHost(browser);
  await hostContext.addInitScript(logDmPings);
  await host.reload(); // the Battle Map with the DM ping log
  await host.waitForFunction(() => window.BattleMapLiveShare);
  await importMap(host, await makeMap(host), { tokens: TOKENS });
  const joinUrl = await startRoom(session);
  return { hostContext, host, hostErrors, session, joinUrl };
}

test.describe('Live Share map pings (Milestone 6)', () => {
  test('a tap pings the same map point for every joined player, whatever their view; waiting players see nothing; the map is untouched', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, host, hostErrors, session, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria' });
    const B = await openPlayer(browser, joinUrl, { name: 'Bram', viewport: { width: 1300, height: 700 } });
    const C = await openPlayer(browser, joinUrl, { name: 'Cyd', viewport: { width: 700, height: 900 } });
    const W = await openPlayer(browser, joinUrl); // connected, never joins
    for (const p of [A, B, C]) await expect.poll(() => p.page.locator('.ls-background-image').count(), { timeout: 15000 }).toBe(1);

    // Three different views: A fitted, B panned, C zoomed.
    const bBox = await B.page.locator(MAP).boundingBox();
    await B.page.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2);
    await B.page.mouse.down();
    await B.page.mouse.move(bBox.x + bBox.width / 2 - 150, bBox.y + bBox.height / 2 + 40, { steps: 5 });
    await B.page.mouse.up();
    const cBox = await C.page.locator(MAP).boundingBox();
    await C.page.mouse.move(cBox.x + cBox.width * 0.6, cBox.y + cBox.height * 0.5);
    await C.page.mouse.wheel(0, -500);
    await settle(B.page);
    await settle(C.page);
    expect(await A.page.locator(MAP).getAttribute('data-view')).toBe('fit');
    expect(await B.page.locator(MAP).getAttribute('data-view')).toBe('player');
    expect(await C.page.locator(MAP).getAttribute('data-view')).toBe('player');
    expect(new Set([await viewBox(A.page), await viewBox(B.page), await viewBox(C.page)]).size).toBe(3);
    // Panning and zooming sent nothing.
    expect(await pingRequests(B.page)).toEqual([]);
    expect(await pingRequests(C.page)).toEqual([]);

    // What the DM's side looks like before the ping.
    const published = await hostSnapshot(host);
    const snapshotsSent = (await sentSnapshots(host)).length;
    const metasSent = (await sentMetas(host)).length;
    const rebuilds = await host.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics().background.rebuilds);
    const battleMapSaved = await host.evaluate(() => window.BattleMapLiveShare.getPlayerSafeState());

    // A clicks the map at world (400, 300).
    await clickWorld(A.page, 400, 300);
    for (const p of [A, B, C]) await expect.poll(() => pingCount(p.page), { timeout: 5000 }).toBe(1);
    const [a, b, c] = [await shownPings(A.page), await shownPings(B.page), await shownPings(C.page)];
    // The same event everywhere: the host's id, the point, the seat.
    const strip = ({ id, x, y, seat, label }) => ({ id, x, y, seat, label });
    expect(strip(b[0])).toEqual(strip(a[0]));
    expect(strip(c[0])).toEqual(strip(a[0]));
    expect(a[0].label).toBe('Aria');
    expect(a[0].seat).toBe(await seatRow(session, 'Aria').getAttribute('data-seat-id'));
    expect(Math.abs(a[0].x - 400)).toBeLessThan(1.5);
    expect(Math.abs(a[0].y - 300)).toBeLessThan(1.5);
    // Each drawn exactly there in its own view.
    for (const shown of [a, b, c]) expectAnchored(shown, a[0].x, a[0].y);
    // The request was the point only.
    const requests = await pingRequests(A.page);
    expect(requests).toHaveLength(1);
    expect(Object.keys(requests[0]).sort()).toEqual(['surface', 'type', 'v', 'x', 'y']);
    expect(requests[0]).toMatchObject({ v: 1, type: 'map-ping', surface: 'battle-map' });

    // 2.4.1: the DM's Battle Map shows it too, with the seat the host gave it, on the same map point.
    await expect.poll(async () => (await dmDrawn(host)).map((p) => [p.label, p.seat]), { timeout: 5000 }).toEqual([['Aria', a[0].seat]]);
    for (const p of await dmDrawn(host)) {
      expect(Math.abs(p.drawn.x - a[0].x)).toBeLessThan(1.5);
      expect(Math.abs(p.drawn.y - a[0].y)).toBeLessThan(1.5);
    }

    // The waiting player got nothing: no ping, no coordinates, no name.
    await A.page.waitForTimeout(300);
    expect(await pingsReceived(W.page)).toBe(0);
    expect(await pingCount(W.page)).toBe(0);
    expect(await W.page.evaluate(() => window.__lsLog.map((m) => m.type))).toEqual(['admission-state']);
    const toWaiting = (await sentText(host)).filter((t) => t.includes('"map-ping"'));
    expect(toWaiting).toHaveLength(3); // one per joined player, nobody else

    // The ping stays on its map point while views change during its life: B pans, C resizes, A zooms then Fits.
    await B.page.mouse.move(bBox.x + 300, bBox.y + 300);
    await B.page.mouse.down();
    await B.page.mouse.move(bBox.x + 200, bBox.y + 250, { steps: 4 });
    await B.page.mouse.up();
    await C.page.setViewportSize({ width: 1100, height: 700 });
    const aBox = await A.page.locator(MAP).boundingBox();
    await A.page.mouse.move(aBox.x + aBox.width * 0.3, aBox.y + aBox.height * 0.3);
    await A.page.mouse.wheel(0, -400);
    expectAnchored(await shownPings(A.page), a[0].x, a[0].y);
    await A.page.getByTestId('map-fit').click();
    for (const p of [A, B, C]) expectAnchored(await shownPings(p.page), a[0].x, a[0].y);
    // None of that was a ping.
    expect(await pingRequests(A.page)).toHaveLength(1);
    expect(await pingRequests(B.page)).toEqual([]);
    expect(await pingRequests(C.page)).toEqual([]);

    // It expires everywhere, leaving nothing behind.
    for (const p of [A, B, C]) await expect.poll(() => pingCount(p.page), { timeout: 6000 }).toBe(0);
    for (const p of [A, B, C]) expect((await playerDiag(p.page)).pings).toMatchObject({ received: 1, showing: 0, shown: 1, expired: 1 });

    // The map is untouched: same publication and revision, nothing re-sent, nothing rebuilt, nothing to save.
    expect(await hostSnapshot(host)).toEqual(published);
    expect((await sentSnapshots(host)).length).toBe(snapshotsSent);
    expect((await sentMetas(host)).length).toBe(metasSent);
    expect(await host.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics().background.rebuilds)).toBe(rebuilds);
    expect(await host.evaluate(() => window.BattleMapLiveShare.getPlayerSafeState())).toEqual(battleMapSaved);
    await expect(host.getByTestId('save-map')).not.toHaveAttribute('data-state', /dirty|saving/);
    for (const p of [A, B, C]) expect(Number(await p.page.locator(MAP).getAttribute('data-revision'))).toBe(published.revision);
    expect(await hostPings(host)).toEqual({ accepted: 1, limited: 0, refused: 0 });

    // A late joiner gets the map and no ping.
    const D = await openPlayer(browser, joinUrl, { name: 'Dara' });
    await D.page.waitForTimeout(300);
    expect(await pingsReceived(D.page)).toBe(0);
    expect(await pingCount(D.page)).toBe(0);

    // Then B pings: every joined player, D included, gets B's own event.
    await clickWorld(B.page, 600, 150);
    for (const p of [A, B, C, D]) await expect.poll(async () => (await shownPings(p.page)).map((s) => s.label), { timeout: 5000 }).toEqual(['Bram']);
    expect(await pingsReceived(W.page)).toBe(0);
    // The DM saw exactly the two accepted pings, each with its own seat and point.
    await expect.poll(() => dmLog(host), { timeout: 5000 }).toEqual([
      { label: 'Aria', seat: a[0].seat, x: a[0].x, y: a[0].y },
      { label: 'Bram', seat: await seatRow(session, 'Bram').getAttribute('data-seat-id'), x: expect.any(Number), y: expect.any(Number) },
    ]);
    const [, bramPing] = await dmLog(host);
    expect(Math.abs(bramPing.x - 600)).toBeLessThan(1.5);
    expect(Math.abs(bramPing.y - 150)).toBeLessThan(1.5);

    expect(hostErrors).toEqual([]);
    for (const p of [A, B, C, D, W]) expect(p.errors).toEqual([]);
    for (const p of [A, B, C, D, W]) await p.context.close();
    await hostContext.close();
  });

  test("rate limit: one player's rapid pings are cut to the limit, others are unaffected, and it recovers", async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, host, hostErrors, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria' });
    const B = await openPlayer(browser, joinUrl, { name: 'Bram' });

    for (let i = 0; i < 10; i++) await clickWorld(A.page, 100 + i * 50, 200);
    const firstAt = Date.now();
    expect(await pingRequests(A.page)).toHaveLength(10); // the page sends each one; the host decides
    await expect.poll(() => hostPings(host), { timeout: 5000 }).toEqual({ accepted: 4, limited: 6, refused: 0 });
    await expect.poll(() => pingsReceived(B.page)).toBe(4);
    expect(await pingsReceived(A.page)).toBe(4); // A sees only what was accepted too
    expect((await playerDiag(A.page)).pings).toMatchObject({ sent: 10, received: 4 });
    // No message for refused pings, and nothing dropped by the general inbound limit.
    expect(await A.page.getByTestId('player-status').textContent()).toBe('Connected to host');
    expect((await diagnostics(host)).players).toMatchObject({ messagesDropped: 0, admitted: 2 });

    // B is not limited by A.
    await clickWorld(B.page, 300, 400);
    await expect.poll(() => pingsReceived(A.page), { timeout: 5000 }).toBe(5);

    // A recovers once its window ends.
    await A.page.waitForTimeout(Math.max(0, 4300 - (Date.now() - firstAt)));
    await clickWorld(A.page, 500, 500);
    await expect.poll(() => pingsReceived(B.page), { timeout: 5000 }).toBe(6);
    await expect.poll(() => hostPings(host)).toEqual({ accepted: 6, limited: 6, refused: 0 });
    expect(await playerState(A.page)).toBe('connected');
    expect(await playerState(B.page)).toBe('connected');

    expect(hostErrors).toEqual([]);
    for (const p of [A, B]) expect(p.errors).toEqual([]);
    for (const p of [A, B]) await p.context.close();
    await hostContext.close();
  });

  test('hostile and removed players: no ping reaches anyone; lock and password leave joined players pinging', async ({ browser }) => {
    test.setTimeout(150000);
    const { hostContext, host, hostErrors, session, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria' });
    const B = await openPlayer(browser, joinUrl, { name: 'Bram' });
    const C = await openPlayer(browser, joinUrl, { name: 'Cyd' });
    const W = await openPlayer(browser, joinUrl);
    const everyone = [A, B, C, W];
    const received = async () => Promise.all(everyone.map((p) => pingsReceived(p.page)));
    const diag0 = (await diagnostics(host)).players;

    // A waiting player sends a well-formed ping: refused by the gate, nobody sees it.
    await sendRaw(W.page, [{ v: 1, type: 'map-ping', surface: 'battle-map', x: 400, y: 300 }]);
    await expect.poll(async () => (await diagnostics(host)).players.messagesRefused).toBe(diag0.messagesRefused + 1);
    expect((await diagnostics(host)).players.lastRefused).toBe('map-ping while unadmitted');

    // A joined player's malformed, forged, out-of-range or wrong-surface pings: protocol errors.
    const junk = [
      { v: 1, type: 'map-ping', surface: 'battle-map', x: '400', y: 300 },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 400 },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 400, y: 300, seat: { id: 'x', name: 'DM' } },
      { v: 1, type: 'map-ping', surface: 'battle-map', x: 1e12, y: 300 },
      { v: 1, type: 'map-ping', surface: 'initiative', x: 400, y: 300 },
      '{"v":1,"type":"map-ping","surface":"battle-map","x":1e999,"y":300}',
      '{"v":1,"type":"map-ping","surface":"battle-map","x":NaN,"y":300}',
    ];
    await sendRaw(A.page, junk);
    await expect.poll(async () => (await diagnostics(host)).players.protocolErrors).toBe(diag0.protocolErrors + junk.length);
    // Off the map: well-formed, refused.
    await sendRaw(A.page, [{ v: 1, type: 'map-ping', surface: 'battle-map', x: 5000, y: 5000 }]);
    await expect.poll(() => hostPings(host)).toEqual({ accepted: 0, limited: 0, refused: 1 });
    await A.page.waitForTimeout(300);
    expect(await received()).toEqual([0, 0, 0, 0]);

    // A real ping from A still works: the session is healthy.
    await clickWorld(A.page, 400, 300);
    await expect.poll(received, { timeout: 5000 }).toEqual([1, 1, 1, 0]);

    // Lock the room and set a password: joined players keep pinging; the waiting one can't join or ping.
    await setRoomLocked(session, true);
    await setRoomPassword(session, 'secret-pw');
    await clickWorld(B.page, 200, 200);
    await expect.poll(received, { timeout: 5000 }).toEqual([2, 2, 2, 0]);
    await session.getByTestId('seat-name').fill('Dara');
    await session.getByTestId('add-seat').click();
    await expect(seatRow(session, 'Dara')).toHaveCount(1);
    // (W's form shows the lock; a raw join is refused as room-locked.)
    const dara = await seatRow(session, 'Dara').getAttribute('data-seat-id');
    await sendRaw(W.page, [{ v: 1, type: 'join-request', seatId: dara, password: 'secret-pw' }, { v: 1, type: 'map-ping', surface: 'battle-map', x: 100, y: 100 }]);
    await expect.poll(() => W.page.evaluate(() => window.__lsLog.filter((m) => m.type === 'join-result').map((m) => m.reason))).toEqual(['room-locked']);
    await removeRoomPassword(session);
    await setRoomLocked(session, false);
    await clickWorld(C.page, 300, 300);
    await expect.poll(received, { timeout: 5000 }).toEqual([3, 3, 3, 0]);

    // The DM kicks A. A's old client never closes its connection (it ignores session-ended) and pings
    // the moment it is told, while the host still holds the link open for the message to arrive.
    await A.page.evaluate(() => {
      RTCDataChannel.prototype.close = () => {};
      RTCPeerConnection.prototype.close = () => {};
      window.__lsPlayerChannel.addEventListener('message', (e) => {
        if (typeof e.data === 'string' && e.data.includes('"session-ended"')) {
          window.__staleState = window.__lsPlayerChannel.readyState;
          window.__lsPlayerChannel.send(JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 400, y: 300 }));
          window.__lsPlayerChannel.send(JSON.stringify({ v: 1, type: 'map-ping', surface: 'battle-map', x: 410, y: 300 }));
        }
      });
    });
    await seatAction(session, await seatRow(session, 'Aria').getAttribute('data-seat-id'), 'kick');
    await expect(A.page.getByTestId('player')).toHaveAttribute('data-state', 'session-ended');
    expect(await A.page.evaluate(() => window.__staleState)).toBe('open'); // the stale pings really went out
    // And its page no longer pings from a click either.
    const aRequests = (await pingRequests(A.page)).length;
    await clickWorld(A.page, 400, 300);
    expect((await pingRequests(A.page)).length).toBe(aRequests);
    await B.page.waitForTimeout(1500);
    expect((await received()).slice(1)).toEqual([3, 3, 0]);
    expect(await hostPings(host)).toMatchObject({ accepted: 3 }); // the panel refreshed during the wait

    // The others still ping each other.
    await clickWorld(B.page, 500, 400);
    await expect.poll(async () => (await received()).slice(1), { timeout: 5000 }).toEqual([4, 4, 0]);
    // 2.4.1: the DM's map showed the four accepted pings only: nothing from the waiting player, the junk,
    // the off-map point, the locked-out join, or the kicked player's stale link.
    await expect.poll(async () => (await dmLog(host)).map((p) => p.label), { timeout: 5000 }).toEqual(['Aria', 'Bram', 'Cyd', 'Bram']);
    expect((await diagnostics(host)).players).toMatchObject({ admitted: 2, sendsBlocked: 0 });
    expect(JSON.stringify((await diagnostics(host)).players)).not.toMatch(/secret-pw|"x":|Aria/);

    expect(hostErrors).toEqual([]);
    for (const p of [B, C, W]) expect(p.errors).toEqual([]);
    for (const p of everyone) await p.context.close();
    await hostContext.close();
  });

  test('input: taps ping once; drags, wheel, Fit, controls, touch pans and pinches never do', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, host, hostErrors, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria', hasTouch: true });
    const page = A.page;
    const requests = async () => (await pingRequests(page)).length;
    const box = await page.locator(MAP).boundingBox();
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // Desktop click: one ping request, and the host's event comes back.
    await page.mouse.click(centre.x, centre.y);
    expect(await requests()).toBe(1);
    await expect.poll(() => pingCount(page), { timeout: 5000 }).toBe(1);
    // A press that moves less than the tap slop is still a tap; more is a pan.
    await page.mouse.move(centre.x - 100, centre.y);
    await page.mouse.down();
    await page.mouse.move(centre.x - 97, centre.y, { steps: 2 });
    await page.mouse.up();
    expect(await requests()).toBe(2);
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    await page.mouse.move(centre.x - 80, centre.y + 30, { steps: 5 });
    await page.mouse.up();
    expect(await page.locator(MAP).getAttribute('data-view')).toBe('player');
    expect(await requests()).toBe(2);
    // Wheel zoom, Fit, the map's other controls and clicks off the map: nothing.
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel(0, -300);
    await page.getByTestId('map-fit').click();
    await page.getByTestId('map-status').click();
    await page.locator('h1').first().click();
    await page.locator('summary').first().click(); // the troubleshooting section
    expect(await requests()).toBe(2);
    // A right-click is not a tap.
    await page.mouse.click(centre.x, centre.y, { button: 'right' });
    expect(await requests()).toBe(2);

    // Touch (pointer events, as a touch screen sends them): a tap pings once; a pan and a pinch don't.
    const touch = (steps) =>
      page.evaluate((steps) => {
        const svg = document.querySelector('[data-testid="player-map"]');
        const r = svg.getBoundingClientRect();
        for (const [type, id, fx, fy] of steps) {
          svg.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, bubbles: true, cancelable: true, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy }));
        }
      }, steps);
    await touch([['pointerdown', 1, 0.5, 0.5], ['pointerup', 1, 0.5, 0.5]]);
    expect(await requests()).toBe(3);
    await touch([['pointerdown', 1, 0.5, 0.5], ['pointermove', 1, 0.4, 0.5], ['pointermove', 1, 0.3, 0.5], ['pointerup', 1, 0.3, 0.5]]);
    expect(await requests()).toBe(3);
    await touch([
      ['pointerdown', 1, 0.45, 0.5], ['pointerdown', 2, 0.55, 0.5],
      ['pointermove', 1, 0.4, 0.5], ['pointermove', 2, 0.6, 0.5],
      ['pointerup', 1, 0.4, 0.5], ['pointerup', 2, 0.6, 0.5],
    ]);
    expect(await requests()).toBe(3);
    // A pinch whose fingers barely move and lift where they landed is still not a tap.
    await touch([['pointerdown', 1, 0.45, 0.5], ['pointerdown', 2, 0.55, 0.5], ['pointerup', 2, 0.55, 0.5], ['pointerup', 1, 0.45, 0.5]]);
    expect(await requests()).toBe(3);
    // A real touchscreen tap (Playwright's touch input).
    await page.touchscreen.tap(centre.x + 40, centre.y + 40);
    expect(await requests()).toBe(4);
    await expect.poll(async () => (await playerDiag(page)).pings.received, { timeout: 6000 }).toBe(4);

    // Every request is a point and nothing else; pan, zoom and taps never sent view state.
    for (const r of await pingRequests(page)) expect(Object.keys(r).sort()).toEqual(['surface', 'type', 'v', 'x', 'y']);
    expect((await page.evaluate(() => window.__playerSent)).join('')).not.toMatch(/view|zoom|viewBox|pinch/i);

    // Leave Session is not a ping, and after leaving a tap sends nothing.
    await page.getByTestId('leave-session').click();
    await expect(page.getByTestId('player')).toHaveAttribute('data-state', 'session-ended', { timeout: 5000 });
    await page.mouse.click(centre.x, centre.y);
    expect(await requests()).toBe(4);
    expect(await pingCount(page)).toBe(0);

    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    await A.context.close();
    await hostContext.close();
  });

  test('lifecycle: a closed Battle Map does not stop pings, reopening replays none, and the session ending clears every marker at once', async ({ browser }) => {
    test.setTimeout(150000);
    const { hostContext, host, hostErrors, session, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria' });
    const B = await openPlayer(browser, joinUrl, { name: 'Bram' });

    // Ping with the Battle Map open, then closed: players keep pinging each other through the session host.
    await clickWorld(A.page, 400, 300);
    await expect.poll(() => pingsReceived(B.page), { timeout: 5000 }).toBe(1);
    await host.close();
    await clickWorld(B.page, 200, 200);
    await expect.poll(() => pingsReceived(A.page), { timeout: 5000 }).toBe(2);
    // Reopening the Battle Map replays nothing, and doesn't change the map players have.
    const reopened = await openBattleMap(hostContext, session, hostErrors);
    await expect(reopened.getByTestId('bm-live-share-status')).not.toHaveAttribute('data-state', 'not-running', { timeout: 15000 });
    await A.page.waitForTimeout(1500);
    expect(await pingsReceived(A.page)).toBe(2);
    expect(await pingsReceived(B.page)).toBe(2);
    expect(await dmLog(reopened)).toEqual([]); // 2.4.1: the DM's map gets no old ping either

    // A ping on screen when the DM ends the session is gone at once, long before it would expire.
    await clickWorld(A.page, 400, 300);
    for (const p of [A, B]) await expect.poll(() => pingCount(p.page), { timeout: 5000 }).toBe(1);
    await expect.poll(() => dmShown(reopened), { timeout: 5000 }).toBe(1);
    const ended = Date.now();
    await endSession(session);
    await expect.poll(() => dmShown(reopened), { timeout: 2500 }).toBe(0);
    for (const p of [A, B]) await expect(p.page.getByTestId('player')).toHaveAttribute('data-state', 'session-ended', { timeout: 5000 });
    for (const p of [A, B]) expect(await pingCount(p.page)).toBe(0);
    expect(Date.now() - ended).toBeLessThan(2500);
    for (const p of [A, B]) expect((await playerDiag(p.page)).pings.showing).toBe(0);
    // Nothing comes back later either.
    await A.page.waitForTimeout(500);
    expect(await pingCount(A.page)).toBe(0);
    await clickWorld(A.page, 400, 300);
    expect((await pingRequests(A.page)).length).toBe(2);

    expect(hostErrors).toEqual([]);
    for (const p of [A, B]) expect(p.errors).toEqual([]);
    for (const p of [A, B]) await p.context.close();
    await hostContext.close();
  });

  test('a lost host connection clears the markers; nothing is drawn before the host accepts', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, hostErrors, session, joinUrl } = await room(browser);
    const A = await openPlayer(browser, joinUrl, { name: 'Aria' });
    // No local echo: right after the tap (same task, before any answer can arrive) nothing is drawn,
    // yet the request has gone; the marker appears only with the host's event.
    const atTap = await A.page.evaluate(() => {
      const svg = document.querySelector('[data-testid="player-map"]');
      const r = svg.getBoundingClientRect();
      const at = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      svg.dispatchEvent(new PointerEvent('pointerdown', at));
      svg.dispatchEvent(new PointerEvent('pointerup', at));
      return { drawn: svg.querySelectorAll('.ls-ping').length, sent: window.__playerSent.filter((m) => m.includes('"map-ping"')).length };
    });
    expect(atTap).toEqual({ drawn: 0, sent: 1 });
    await expect.poll(() => pingCount(A.page), { timeout: 5000 }).toBe(1);
    // The session page goes away (closed, not ended): the player's marker goes with the connection.
    await session.close({ runBeforeUnload: false });
    await expect.poll(() => pingCount(A.page), { timeout: 2000 }).toBe(0);
    await expect(A.page.getByTestId('player')).toHaveAttribute('data-state', /host-disconnected|session-ended|host-reconnecting/, { timeout: 10000 }); // 7C.2: waits for the DM's page
    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    await A.context.close();
    await hostContext.close();
  });
});
