// Live Share Milestone 7A.2: a player takes its seat back by itself after a reload or a lost
// connection, on real peers (relay, WebRTC, the session page as host).
//
// The record (seat id + the host's credential) lives in the tab's sessionStorage. What these prove:
//   - a lost connection keeps the last map on screen, marked not live, reconnects on a fresh transport
//     with exactly one rejoin-request, and the map, updates and pings work again afterwards;
//   - Leave, kick, reset, disable and End clear the record: nothing reconnects, not even a reload;
//   - two tabs holding the same record (a duplicated tab): the first valid reclaim wins and rotates the
//     credential; later use of the old credential is rejected, so the other tab stops on "can no longer
//     be restored" with its record cleared; no ping-pong;
//   - an attempt that times out while its TURN request is still in flight can't act when that request
//     finally answers: the page's transport generation check stops it (fake clock, held request);
//   - nothing is attempted while the page is hidden; shown again, it reconnects at once;
//   - a host that is gone ends the reconnect at once (no retry loop), and a record the host doesn't know
//     ends on the normal join form;
//   - the credential is never shown, logged in the diagnostics, or kept in localStorage.
// (Reload itself: live-share-join-flow.spec.js. A connected-seat takeover by a raw rejoin-request:
// live-share-admission.spec.js.)
import { test, expect } from '@playwright/test';
import { openHost, hostSnapshot, importMap, makeMap, watchErrors, recordPlayerTraffic, startRoom, addSeat, seatAction, chooseSeat, diagnostics, endSession } from '../helpers/battlemap-live-share.js';

const BARD = { id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true };
const PREFIX = 'dmtoolbox.liveShare.seat.v1:';
const MAP = '[data-testid="player-map"]';

// Test-only page instrumentation: what the page sends on its data channels, the presentation states and
// status lines it shows (in order), and a switch for document visibility.
function instrumentPlayer() {
  window.__sent = [];
  window.__dropLeave = false; // a Leave that never reaches the host
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    if (typeof data === 'string') {
      let type = 'unparsed';
      try {
        type = JSON.parse(data).type;
      } catch {
        // counted as unparsed
      }
      window.__sent.push(type);
      if (type === 'leave' && window.__dropLeave) return undefined;
    }
    return send.call(this, data);
  };
  // A session-ended message that never arrives (lost on the way).
  window.__dropEnded = false;
  const onmessage = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'onmessage');
  Object.defineProperty(RTCDataChannel.prototype, 'onmessage', {
    configurable: true,
    get() {
      return onmessage.get.call(this);
    },
    set(fn) {
      onmessage.set.call(this, (e) => {
        const text = typeof e.data === 'string' ? e.data : null;
        if (text && text.includes('"surface-snapshot"')) window.__lastSnapshotText = text;
        if (window.__dropEnded && text && text.includes('"session-ended"')) return undefined;
        // Asset answers (metadata, chunks, aborts) that never arrive.
        if (window.__dropAssets && (!text || text.includes('"type":"asset-'))) return undefined;
        if (text && text.includes('"surface-snapshot"') && (typeof window.__revisionShift === 'number' || window.__duplicateSnapshots)) {
          // What a host whose revisions restarted would send (7C): the same snapshot, a lower revision.
          const m = JSON.parse(text);
          if (typeof window.__revisionShift === 'number') m.revision -= window.__revisionShift;
          const ev = new MessageEvent('message', { data: JSON.stringify(m) });
          fn(ev);
          if (window.__duplicateSnapshots) fn(ev);
          return undefined;
        }
        return fn(e);
      });
    },
  });
  // While frozen, nothing this page closes really closes: the host keeps seeing the old connection (a
  // phone whose network changed: its old link looks alive to the host for a while).
  window.__freeze = false;
  for (const C of [RTCPeerConnection, RTCDataChannel, WebSocket]) {
    const close = C.prototype.close;
    C.prototype.close = function (...args) {
      if (!window.__freeze) return close.apply(this, args);
    };
  }
  // Peer connections this page created.
  window.__pcs = 0;
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    window.__pcs += 1;
    return new PC(...args);
  };
  window.RTCPeerConnection.prototype = PC.prototype;
  window.__hidden = false;
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hidden });
  window.__setHidden = (h) => {
    window.__hidden = h;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  window.__states = [];
  window.__statuses = [];
  window.__mapStatuses = [];
  document.addEventListener('DOMContentLoaded', () => {
    const watch = (el, read, into) => {
      const push = () => {
        if (into.at(-1) !== read()) into.push(read());
      };
      push();
      new MutationObserver(push).observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    };
    const player = document.getElementById('ls-player');
    watch(player, () => player.dataset.state, window.__states);
    watch(document.getElementById('ls-player-status'), () => document.getElementById('ls-player-status').textContent, window.__statuses);
    const mapStatus = document.getElementById('ls-map-status');
    watch(mapStatus, () => `${mapStatus.textContent}|${document.getElementById('ls-map-section').classList.contains('ls-map-disconnected')}`, window.__mapStatuses);
  });
}

const roomOf = (joinUrl) => new URLSearchParams(new URL(joinUrl).hash.slice(1)).get('room');
const sent = (player, type) => player.evaluate((t) => window.__sent.filter((x) => x === t).length, type);
const seen = (player, name) => player.evaluate((n) => window[n], name);
const state = (player) => player.getByTestId('player');
const seatState = (session, seatId) => session.locator(`[data-testid="seat"][data-seat-id="${seatId}"]`).getAttribute('data-state');
const records = (player) =>
  player.evaluate((prefix) => Object.keys(sessionStorage).filter((k) => k.startsWith(prefix)).map((k) => JSON.parse(sessionStorage.getItem(k))), PREFIX);
const playerRevision = async (player) => Number(await player.getByTestId('player-map').getAttribute('data-revision'));
// Cut this player's peer connection from its own side (as a network drop would): its data channel closes.
const dropLink = (player) => player.evaluate(() => window.__lsPlayerChannel.close());

async function openPlayer(browser, joinUrl, { record } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  if (record) {
    // A tab that already holds a record (a duplicated tab, or one written by the test).
    await context.addInitScript(
      ([key, value]) => {
        if (!window.__seeded) sessionStorage.setItem(key, value);
        window.__seeded = true;
      },
      [PREFIX + roomOf(joinUrl), JSON.stringify(record)]
    );
  }
  // First: it patches the browser's own RTCPeerConnection, before recordPlayerTraffic wraps it.
  await context.addInitScript(instrumentPlayer);
  await context.addInitScript(recordPlayerTraffic);
  const player = await context.newPage();
  const errors = watchErrors(player);
  await player.goto(joinUrl);
  return { context, player, errors };
}
async function joined(browser, joinUrl, name) {
  const p = await openPlayer(browser, joinUrl);
  await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
  expect(await chooseSeat(p.player, name)).toBe(`Joined as ${name}`);
  await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
  return p;
}

async function dmWithMap(browser) {
  const dm = await openHost(browser);
  const mapUrl = await makeMap(dm.host);
  await importMap(dm.host, mapUrl, { tokens: [BARD] });
  await expect.poll(async () => (await hostSnapshot(dm.host))?.background, { timeout: 15000 }).not.toBeNull();
  dm.moveAndSave = async (x) => {
    const before = (await hostSnapshot(dm.host)).revision;
    await importMap(dm.host, mapUrl, { tokens: [{ ...BARD, x }] });
    await expect.poll(async () => (await hostSnapshot(dm.host)).revision, { timeout: 15000 }).toBeGreaterThan(before);
    return (await hostSnapshot(dm.host)).revision;
  };
  return { ...dm, joinUrl: await startRoom(dm.session) };
}

test.describe('Live Share player reconnect (7A.2)', () => {
  test('a dropped connection reconnects by itself: the last map stays, marked not live, then live again; one rejoin-request; updates and pings work after', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, host, session, hostErrors, joinUrl, moveAndSave } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    const p = await joined(browser, joinUrl, 'Aria');
    const other = await joined(browser, joinUrl, 'Brom');
    const revision = await playerRevision(p.player);
    expect(revision).toBeGreaterThan(0);
    const [before] = await records(p.player);
    expect(await seen(p.player, '__pcs')).toBe(1);
    // The map image is here, and the player has zoomed in (a local view).
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 15000 });
    await p.player.locator(MAP).scrollIntoViewIfNeeded();
    const fitted = await p.player.locator(MAP).getAttribute('viewBox');
    await p.player.locator(MAP).hover();
    await p.player.mouse.wheel(0, -400);
    await expect.poll(() => p.player.locator(MAP).getAttribute('viewBox')).not.toBe(fitted);
    const zoomed = await p.player.locator(MAP).getAttribute('viewBox');
    const assetsBefore = (await diagnostics(p.player)).assets;
    const hostRevision = (await hostSnapshot(host)).revision;

    await dropLink(p.player);
    // A burst of reasons to try now while reconnecting: still one attempt at a time.
    await p.player.evaluate(() => {
      for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('online'));
      for (let i = 0; i < 3; i++) {
        window.__setHidden(true);
        window.__setHidden(false);
      }
    });
    await expect(p.player.getByTestId('join-status')).toHaveText('Joined as Aria');
    await expect.poll(() => seen(p.player, '__states'), { timeout: 30000 }).toEqual(expect.arrayContaining(['reconnecting']));
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    const states = await seen(p.player, '__states');
    expect(states.slice(states.indexOf('reconnecting'))).not.toContain('ready-to-join');
    expect(await seen(p.player, '__statuses')).toContain('Connection lost. Reconnecting…');
    // The last map stayed on screen, marked as not live, and is live again.
    const mapStatuses = await seen(p.player, '__mapStatuses');
    expect(mapStatuses).toContain(`Disconnected — showing the last map received (revision ${revision})|true`);
    await expect(p.player.getByTestId('map-status')).toHaveText(`Live — revision ${revision}`);
    await expect(p.player.locator('[data-testid="map-section"].ls-map-disconnected')).toHaveCount(0);

    // Exactly one automatic rejoin-request, and the credential rotated.
    expect(await sent(p.player, 'rejoin-request')).toBe(1);
    expect(await sent(p.player, 'join-request')).toBe(1);
    expect(await seen(p.player, '__pcs')).toBe(2); // the original and one fresh connection, no more
    const [after] = await records(p.player);
    expect(after.seatId).toBe(seatA);
    expect(after.credential).not.toBe(before.credential);
    await expect.poll(() => seatState(session, seatA)).toBe('claimed');
    await expect(session.getByTestId('player-count')).toHaveText('2 players joined', { timeout: 10000 });
    await expect.poll(async () => (await diagnostics(host)).players?.replaced ?? 0, { timeout: 5000 }).toBe(0); // a dropped seat, not a takeover

    // 7A.3: the new admission reset the revision floor and the asset transfers, and kept what is
    // verified: the map image is shown from the cache (asked for once, received once, ever), and the
    // player's zoom stayed. The reconnect itself changed nothing on the host (no new revision).
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.');
    await expect(p.player.locator('.ls-background-image')).toHaveCount(1);
    expect(await p.player.locator(MAP).getAttribute('viewBox')).toBe(zoomed);
    const assetsAfter = (await diagnostics(p.player)).assets;
    expect(assetsAfter).toMatchObject({ requested: assetsBefore.requested, received: assetsBefore.received, failed: 0, transportResets: 2 });
    expect((await diagnostics(p.player)).snapshots.revisionFloorResets).toBe(2); // the join, then the reclaim
    expect((await hostSnapshot(host)).revision).toBe(hostRevision);

    // Updates reach the reconnected player; a ping goes and comes back.
    const next = await moveAndSave(300);
    await expect.poll(() => playerRevision(p.player), { timeout: 15000 }).toBe(next);
    await p.player.locator(MAP).scrollIntoViewIfNeeded();
    await p.player.locator(MAP).click();
    await expect.poll(() => sent(p.player, 'map-ping')).toBe(1);
    // The host accepted it from the new connection and sent it to every admitted player.
    for (const page of [p.player, other.player]) await expect.poll(() => page.locator(`${MAP} .ls-ping`).count(), { timeout: 5000 }).toBe(1);
    expect(await p.player.evaluate(() => window.__lsLog.filter((m) => m.type === 'map-ping').length)).toBe(1);

    // The credential is in sessionStorage only: never shown, in the diagnostics, or in localStorage.
    const page = await p.player.evaluate(() => document.documentElement.outerHTML + JSON.stringify(Object.entries(localStorage)));
    for (const c of [before.credential, after.credential]) expect(page).not.toContain(c);
    expect((await diagnostics(p.player)).recovery).toMatchObject({ mode: 'idle', reconnectSucceeded: 1, automaticRejoinSent: 1, storageErrors: 0 });

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    expect(other.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
    await other.context.close();
  });

  // 7A.3: a host whose revisions restarted (what 7C host recovery will do). Modelled on the player's
  // side: from the reconnect on, every snapshot arrives with its revision shifted down, so the host's
  // current snapshot comes in as revision 1 while the player has shown a higher one.
  test('after a reconnect the host\'s current snapshot is applied even with a lower revision; stale and repeated revisions are ignored again', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, host, session, hostErrors, joinUrl, moveAndSave } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await moveAndSave(200);
    const high = await moveAndSave(300);
    await expect.poll(() => playerRevision(p.player), { timeout: 15000 }).toBe(high);
    expect(high).toBeGreaterThan(2);

    await p.player.evaluate((shift) => (window.__revisionShift = shift), high - 1);
    await dropLink(p.player);
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    // The host sent its current snapshot (revision `high`), seen as revision 1: applied.
    await expect.poll(() => playerRevision(p.player), { timeout: 15000 }).toBe(1);
    await expect(p.player.getByTestId('map-status')).toHaveText('Live — revision 1');
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.');
    expect((await hostSnapshot(host)).revision).toBe(high); // nothing changed on the host

    // The new epoch moves on: the next save arrives as revision 2.
    await moveAndSave(400);
    await expect.poll(() => playerRevision(p.player), { timeout: 15000 }).toBe(2);
    // Stale protection is back: a snapshot delivered twice is applied once.
    const ignored = (await diagnostics(p.player)).snapshots.snapshotsIgnoredStale;
    await p.player.evaluate(() => (window.__duplicateSnapshots = true));
    await moveAndSave(500);
    await expect.poll(() => playerRevision(p.player), { timeout: 15000 }).toBe(3);
    await expect.poll(async () => (await diagnostics(p.player)).snapshots.snapshotsIgnoredStale).toBe(ignored + 1);
    await expect(p.player.locator(`${MAP} .ls-token`)).toHaveCount(1);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  // 7A.3: the old connection's asset transfer state doesn't carry over. Here the first connection
  // asked for the map image and its answers never arrived: without the reset the image stays
  // "asked for" forever and is never asked for again on the new connection.
  test('an asset asked for on a connection that died is asked for again after the reconnect and arrives', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const p = await openPlayer(browser, joinUrl);
    await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await p.player.evaluate(() => (window.__dropAssets = true));
    expect(await chooseSeat(p.player, 'Aria')).toBe('Joined as Aria');
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    // The host sent the image; none of it reached the page.
    await expect.poll(async () => (await diagnostics(session)).assets.sent, { timeout: 15000 }).toBeGreaterThanOrEqual(1);
    await expect(p.player.getByTestId('map-assets')).toHaveText('Loading the map image…');
    expect((await diagnostics(p.player)).assets).toMatchObject({ requested: 1, received: 0, waiting: 1 });

    await p.player.evaluate(() => (window.__dropAssets = false));
    await dropLink(p.player);
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 15000 });
    await expect(p.player.locator('.ls-background-image')).toHaveCount(1);
    expect((await diagnostics(p.player)).assets).toMatchObject({ requested: 2, received: 1, failed: 0, waiting: 0 });

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  // 7A.3: after the new admission, nothing from the retired connection may reach the map, the assets or
  // the session: not a late asset abort (it would cancel the new connection's transfer of the same
  // asset), not a late snapshot (it would raise the new revision floor), not a late removal. The asset
  // cache can't tell connections apart; the page's transport generation check is what stops them.
  // Deterministic: the messages are handed straight to the old channel's own message handler.
  test('late messages from the retired connection change nothing: no abort of the new transfer, no revision, no removal', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const bgId = (await hostSnapshot(host)).background.assetId;
    const p = await openPlayer(browser, joinUrl);
    await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await p.player.evaluate(() => (window.__dropAssets = true)); // the image never arrives on either connection
    expect(await chooseSeat(p.player, 'Aria')).toBe('Joined as Aria');
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    await p.player.evaluate(() => (window.__oldChannel = window.__lsPlayerChannel));
    await dropLink(p.player);
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    // The new connection asked for the image again; its transfer is under way (answers held).
    await expect.poll(async () => (await diagnostics(p.player)).assets.requested, { timeout: 15000 }).toBe(2);
    await expect.poll(async () => (await diagnostics(session)).assets.sent, { timeout: 15000 }).toBeGreaterThanOrEqual(2);
    const revision = await playerRevision(p.player);
    await p.player.evaluate(() => (window.__dropAssets = false));

    await p.player.evaluate((assetId) => {
      const old = window.__oldChannel;
      const deliver = (m) => old.onmessage(new MessageEvent('message', { data: typeof m === 'string' ? m : JSON.stringify(m) }));
      deliver({ v: 1, type: 'asset-abort', assetId, reason: 'limit' });
      const snapshot = JSON.parse(window.__lastSnapshotText);
      snapshot.revision = 999;
      deliver(snapshot);
      deliver({ v: 1, type: 'session-ended', reason: 'kicked' });
    }, bgId);
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected');
    expect(await playerRevision(p.player)).toBe(revision);
    expect((await diagnostics(p.player)).assets).toMatchObject({ failed: 0, aborted: 0, waiting: 1 });
    await expect(p.player.getByTestId('map-assets')).not.toHaveText('The map image could not be loaded.');
    expect(await records(p.player)).toHaveLength(1);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  // The mobile case 7A.1 exists for: the player's side has lost the connection, but the host still sees
  // the old link as connected when the replacement arrives with the credential.
  test('the host still sees the old connection: the replacement takes the seat over (7A.1), the old link is closed, no DM reset', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await p.player.evaluate(() => {
      window.__freeze = true;
      window.__lsPlayerChannel.onclose(); // the page's link reports a close; nothing actually closes
    });
    await expect.poll(() => seen(p.player, '__states'), { timeout: 10000 }).toEqual(expect.arrayContaining(['reconnecting']));
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    expect(await sent(p.player, 'rejoin-request')).toBe(1);
    // A takeover, not a reclaim of a disconnected seat: the host replaced the old link.
    await expect.poll(async () => (await diagnostics(host)).players.replaced, { timeout: 10000 }).toBe(1);
    expect(await seatState(session, seatA)).toBe('claimed');
    await expect(session.getByTestId('player-count')).toHaveText('1 player joined', { timeout: 10000 });
    await p.player.evaluate(() => (window.__freeze = false));
    await p.player.locator(MAP).scrollIntoViewIfNeeded();
    await p.player.locator(MAP).click();
    await expect.poll(() => p.player.locator(`${MAP} .ls-ping`).count(), { timeout: 5000 }).toBe(1);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('a Leave that never reaches the host still never reconnects: the record was cleared before it was sent', async ({ browser }) => {
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await p.player.evaluate(() => (window.__dropLeave = true));
    await p.player.getByTestId('leave-session').click();
    await expect(p.player.getByTestId('player-status')).toHaveText('You left the session.', { timeout: 10000 });
    expect(await records(p.player)).toEqual([]);
    expect(await sent(p.player, 'leave')).toBe(1);
    // The host never got the leave: the seat waits for a reconnect that will not come.
    await expect.poll(() => seatState(session, seatA), { timeout: 10000 }).toBe('claimed-disconnected');
    await p.player.waitForTimeout(2000);
    expect(await seen(p.player, '__pcs')).toBe(1);
    await p.player.reload();
    await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await seen(p.player, '__states')).not.toContain('reconnecting');
    expect(await sent(p.player, 'rejoin-request')).toBe(0);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('Leave while reconnecting: nothing reconnects afterwards', async ({ browser }) => {
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await p.player.evaluate(() => window.__setHidden(true)); // holds the reconnect back
    await dropLink(p.player);
    await expect(state(p.player)).toHaveAttribute('data-state', 'reconnecting', { timeout: 10000 });
    await p.player.getByTestId('leave-session').click();
    await expect(state(p.player)).toHaveAttribute('data-state', 'session-ended');
    await expect(p.player.getByTestId('player-status')).toHaveText('You left the session.');
    expect(await records(p.player)).toEqual([]);
    await p.player.evaluate(() => {
      window.__setHidden(false);
      window.dispatchEvent(new Event('online'));
    });
    await p.player.waitForTimeout(3000);
    expect(await seen(p.player, '__pcs')).toBe(1);
    expect(await sent(p.player, 'rejoin-request')).toBe(0);
    await expect(state(p.player)).toHaveAttribute('data-state', 'session-ended');

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('a removal message that never arrives: the reconnect is refused (invalid-credential), the record cleared, the join form shown', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    const p = await joined(browser, joinUrl, 'Aria');
    await p.player.evaluate(() => (window.__dropEnded = true));
    await seatAction(session, seatA, 'kick');
    // The host closed the link; the page never heard why, so it tries its (now invalid) credential once.
    await expect(state(p.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    expect(await seen(p.player, '__states')).toContain('reconnecting');
    expect(await sent(p.player, 'rejoin-request')).toBe(1);
    expect(await records(p.player)).toEqual([]);
    await expect(p.player.getByTestId('join-error')).toHaveText('Your previous seat can no longer be restored.');
    await p.player.waitForTimeout(2000);
    expect(await sent(p.player, 'rejoin-request')).toBe(1);
    expect(await chooseSeat(p.player, 'Brom')).toBe('Joined as Brom');

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('sessionStorage that throws: the player joins and stays joined; there is just no recovery', async ({ browser }) => {
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const context = await browser.newContext();
    await context.addInitScript(() => {
      for (const name of ['getItem', 'setItem', 'removeItem', 'key']) {
        const real = Storage.prototype[name];
        Storage.prototype[name] = function (...args) {
          if (this === window.sessionStorage) throw new DOMException('denied', 'SecurityError');
          return real.apply(this, args);
        };
      }
    });
    await context.addInitScript(instrumentPlayer);
    await context.addInitScript(recordPlayerTraffic);
    const player = await context.newPage();
    const errors = watchErrors(player);
    await player.goto(joinUrl);
    await expect(player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await chooseSeat(player, 'Aria')).toBe('Joined as Aria');
    await expect(state(player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    await expect.poll(async () => (await diagnostics(player)).recovery.saveFailed).toBe(1);
    expect((await diagnostics(player)).recovery.storageErrors).toBeGreaterThanOrEqual(1);
    await player.waitForTimeout(1000);
    await expect(state(player)).toHaveAttribute('data-state', 'connected');

    expect(hostErrors).toEqual([]);
    expect(errors).toEqual([]);
    await hostContext.close();
    await context.close();
  });

  test('Leave clears the record first: a reload afterwards shows the join form and sends no rejoin-request', async ({ browser }) => {
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    expect(await records(p.player)).toHaveLength(1);
    await p.player.getByTestId('leave-session').click();
    expect(await records(p.player)).toEqual([]); // at once, before the host answers
    await expect(p.player.getByTestId('player-status')).toHaveText('You left the session.', { timeout: 10000 });
    await expect.poll(() => seatState(session, seatA)).toBe('available');

    await p.player.reload();
    await expect(p.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await seen(p.player, '__states')).not.toContain('reconnecting');
    expect(await sent(p.player, 'rejoin-request')).toBe(0);
    expect(await chooseSeat(p.player, 'Aria')).toBe('Joined as Aria'); // free to join normally

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('kick, reset, disable and End clear the record: nothing reconnects, not even a reload', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const names = ['Aria', 'Brom', 'Cael', 'Dara'];
    const ids = {};
    for (const n of names) ids[n] = await addSeat(session, n);
    const players = {};
    for (const n of names) players[n] = await joined(browser, joinUrl, n);
    await seatAction(session, ids.Aria, 'kick');
    await seatAction(session, ids.Brom, 'reset');
    await seatAction(session, ids.Cael, 'disable');
    for (const n of ['Aria', 'Brom', 'Cael']) {
      await expect(state(players[n].player)).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
      expect(await records(players[n].player)).toEqual([]);
      await players[n].player.reload();
      await expect(players[n].player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
      expect(await seen(players[n].player, '__states')).not.toContain('reconnecting');
      expect(await sent(players[n].player, 'rejoin-request')).toBe(0);
    }
    await endSession(session);
    await expect(state(players.Dara.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
    await expect(players.Dara.player.getByTestId('player-status')).toHaveText('The host ended the session.');
    expect(await records(players.Dara.player)).toEqual([]);
    await players.Dara.player.reload();
    // 7C.2: the ended recovery room is tombstoned by the relay, which answers host-left (4410).
    await expect(state(players.Dara.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 20000 });
    await expect(players.Dara.player.getByTestId('player-status')).toHaveText('The host ended the session.');
    expect(await seen(players.Dara.player, '__states')).not.toContain('reconnecting');
    expect(await sent(players.Dara.player, 'rejoin-request')).toBe(0);

    expect(hostErrors).toEqual([]);
    for (const n of names) expect(players[n].errors).toEqual([]);
    await hostContext.close();
    for (const n of names) await players[n].context.close();
  });

  test('two tabs with the same record (a duplicated tab): the first valid reclaim wins and rotates the credential, the old one is rejected; no ping-pong', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    const a = await joined(browser, joinUrl, 'Aria');
    const [record] = await records(a.player);

    const b = await openPlayer(browser, joinUrl, { record });
    await expect(b.player.getByTestId('join-status')).toHaveText('Joined as Aria', { timeout: 30000 });
    await expect(state(b.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    expect((await seen(b.player, '__states'))[0]).toBe('reconnecting');

    // The older tab was replaced: it tries its (now spent) credential once and stops.
    await expect(state(a.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    await expect(a.player.getByTestId('join-error')).toHaveText('Your previous seat can no longer be restored.');
    await expect(a.player.getByTestId('join-panel')).toBeVisible();
    expect(await records(a.player)).toEqual([]);

    // Settled: one holder, one takeover, one rejoin-request each, and it stays that way.
    await a.player.waitForTimeout(4000);
    expect(await sent(a.player, 'rejoin-request')).toBe(1);
    expect(await sent(b.player, 'rejoin-request')).toBe(1);
    await expect(state(b.player)).toHaveAttribute('data-state', 'connected');
    await expect(state(a.player)).toHaveAttribute('data-state', 'seat-not-restored');
    expect(await seatState(session, seatA)).toBe('claimed');
    await expect.poll(async () => (await diagnostics(host)).players.replaced, { timeout: 10000 }).toBe(1);
    const [bRecord] = await records(b.player);
    expect(bRecord.credential).not.toBe(record.credential);
    // The winner pings; the replaced tab (no longer admitted) receives nothing.
    await b.player.locator(MAP).scrollIntoViewIfNeeded();
    await b.player.locator(MAP).click();
    await expect.poll(() => b.player.locator(`${MAP} .ls-ping`).count(), { timeout: 5000 }).toBe(1);
    expect(await a.player.evaluate(() => window.__lsLog.filter((m) => m.type === 'map-ping').length)).toBe(0);

    expect(hostErrors).toEqual([]);
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    await hostContext.close();
    await a.context.close();
    await b.context.close();
  });

  test('hidden: nothing is attempted while the page is hidden (an online event included); shown again, it reconnects at once', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await p.player.evaluate(() => window.__setHidden(true));
    await dropLink(p.player);
    await expect(state(p.player)).toHaveAttribute('data-state', 'reconnecting', { timeout: 10000 });
    await p.player.waitForTimeout(3000);
    await p.player.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.player.waitForTimeout(1000);
    expect(await sent(p.player, 'rejoin-request')).toBe(0);
    await expect(state(p.player)).toHaveAttribute('data-state', 'reconnecting');
    expect((await diagnostics(p.player)).recovery).toMatchObject({ mode: 'recovering', reconnectAttempts: 0 });

    await p.player.evaluate(() => window.__setHidden(false));
    await expect(state(p.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    expect(await sent(p.player, 'rejoin-request')).toBe(1);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  // 7C.2: closing the DM's page (not End) leaves the room to the relay's grace. The player waits on
  // its relay connection: no retry loop, no rejoin, the record kept for the host's return; a reload
  // finds the host still away and waits the same way. (Expiry: live-share-host-recovery.spec.js.)
  test('the host page closes: the player waits for it (no retry loop), keeps its record, and a reload waits the same way', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const p = await joined(browser, joinUrl, 'Aria');
    await session.close({ runBeforeUnload: false });
    await expect(state(p.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
    await expect(p.player.getByTestId('player-status')).toHaveText("The DM's Live Share page is reconnecting…");
    expect(await records(p.player)).toHaveLength(1);
    await p.player.waitForTimeout(3000);
    expect(await sent(p.player, 'rejoin-request')).toBe(0);
    const d = await diagnostics(p.player);
    expect(d.recovery.mode).toBe('host-away');
    expect(d.recovery.reconnectAttempts).toBeLessThanOrEqual(1);
    expect(d.transportsOpened).toBeLessThanOrEqual(2);

    await p.player.reload();
    await expect(state(p.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 20000 });
    await p.player.waitForTimeout(2000);
    expect((await diagnostics(p.player)).transportsOpened).toBe(1); // one relay connection, kept
    expect(await sent(p.player, 'rejoin-request')).toBe(0);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  // The one path the page's transport generation check guards that the controller's attempt token can't:
  // openTransport() awaits the TURN credentials before it touches anything, so an attempt that is retired
  // during that await resumes later on its own. The controller's token is consulted only by transport
  // callbacks; this continuation runs before any exist and would otherwise open a relay socket and
  // replace the page's current `signaling` / `link`. Deterministic: the page's fake clock fires the 25 s
  // attempt deadline, and the TURN requests are held (ignoring their own abort) until the test answers.
  test('an attempt retired while its TURN request is in flight does nothing when the request answers late; the next attempt proceeds', async ({ browser }) => {
    test.setTimeout(90000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    await context.clock.install();
    await context.addInitScript(instrumentPlayer);
    await context.addInitScript(recordPlayerTraffic);
    await context.addInitScript(() => {
      // TURN requests made while __holdIce is set wait for the test (and ignore their abort signal).
      window.__holdIce = false;
      window.__iceGates = [];
      const realFetch = window.fetch;
      window.fetch = function (url, ...rest) {
        if (window.__holdIce && String(url).includes('/turn-credentials')) {
          return new Promise((resolve) => window.__iceGates.push(() => resolve(new Response('', { status: 503 }))));
        }
        return realFetch.call(this, url, ...rest);
      };
      // Relay sockets this page opened.
      window.__ws = 0;
      const WS = window.WebSocket;
      const Counted = function (...args) {
        window.__ws += 1;
        return new WS(...args);
      };
      Counted.prototype = WS.prototype;
      Object.setPrototypeOf(Counted, WS);
      window.WebSocket = Counted;
    });
    const player = await context.newPage();
    const errors = watchErrors(player);
    await player.goto(joinUrl);
    await expect(player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await chooseSeat(player, 'Aria')).toBe('Joined as Aria');
    await expect(state(player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    expect(await seen(player, '__ws')).toBe(1);

    // From here the page's timers run only when the test says so.
    await player.clock.pauseAt((await player.evaluate(() => Date.now())) + 100);
    await player.evaluate(() => (window.__holdIce = true));
    await dropLink(player);
    await expect(state(player)).toHaveAttribute('data-state', 'reconnecting');
    // Attempt A starts (first retry ≤ 600 ms) and waits on its TURN request.
    await player.clock.runFor(700);
    await expect.poll(() => player.evaluate(() => window.__iceGates.length)).toBe(1);
    // A's 25 s deadline: A is retired. Then B starts (next retry ≤ 1.2 s) and waits on its own request.
    await player.clock.runFor(25000);
    expect(await player.evaluate(() => window.__iceGates.length)).toBe(1);
    await player.clock.runFor(1300);
    await expect.poll(() => player.evaluate(() => window.__iceGates.length)).toBe(2);

    // A's request answers now. Its continuation runs in microtasks: flush them, then look.
    const afterA = await player.evaluate(async () => {
      window.__iceGates[0]();
      for (let i = 0; i < 50; i++) await null;
      return { ws: window.__ws, pcs: window.__pcs, state: document.getElementById('ls-player').dataset.state, rejoins: window.__sent.filter((t) => t === 'rejoin-request').length };
    });
    expect(afterA).toEqual({ ws: 1, pcs: 1, state: 'reconnecting', rejoins: 0 }); // A opened nothing, changed nothing
    // 7A.3: an attempt that failed reset nothing: the receive state is reset only when the host admits
    // the player again (the one reset so far is the original join's). The map and its image stay.
    await player.getByTestId('map-fit').dispatchEvent('click'); // re-renders the diagnostics (no actionability wait: the clock is paused)
    const during = await diagnostics(player);
    expect([during.snapshots.revisionFloorResets, during.assets.transportResets]).toEqual([1, 1]);
    expect(during.assets).toMatchObject({ failed: 0 });
    await expect(player.getByTestId('map-assets')).toHaveText('Map image shown.');

    // B's request answers: B, still the current attempt, reconnects normally.
    await player.evaluate(() => window.__iceGates[1]());
    await player.clock.resume();
    await expect(state(player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(player.getByTestId('join-status')).toHaveText('Joined as Aria');
    expect(await sent(player, 'rejoin-request')).toBe(1);
    expect(await seen(player, '__ws')).toBe(2); // the first connection and B's: none for A
    expect(await seen(player, '__pcs')).toBe(2);
    expect((await diagnostics(player)).recovery).toMatchObject({ mode: 'idle', reconnectAttempts: 2, reconnectSucceeded: 1, automaticRejoinSent: 1 });
    const settled = await diagnostics(player);
    expect([settled.snapshots.revisionFloorResets, settled.assets.transportResets]).toEqual([2, 2]); // the join and the one admission back

    expect(hostErrors).toEqual([]);
    expect(errors).toEqual([]);
    await hostContext.close();
    await context.close();
  });

  test('a record the host does not know: "can no longer be restored", the record cleared, the normal join form works', async ({ browser }) => {
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const seatA = await addSeat(session, 'Aria');
    const p = await openPlayer(browser, joinUrl, { record: { v: 1, seatId: seatA, credential: 'x'.repeat(43), savedAt: 1 } });
    await expect(state(p.player)).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    expect((await seen(p.player, '__states'))[0]).toBe('reconnecting');
    await expect(p.player.getByTestId('player-status')).toHaveText('Your previous seat can no longer be restored.');
    await expect(p.player.getByTestId('join-error')).toHaveText('Your previous seat can no longer be restored.');
    expect(await records(p.player)).toEqual([]);
    expect(await sent(p.player, 'rejoin-request')).toBe(1);
    expect(await seatState(session, seatA)).toBe('available');

    expect(await chooseSeat(p.player, 'Aria')).toBe('Joined as Aria');
    await expect(p.player.getByTestId('join-error')).toHaveText('');
    expect((await records(p.player)).map((r) => r.seatId)).toEqual([seatA]);

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });
});
