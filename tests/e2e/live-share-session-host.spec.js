// Live Share Milestone 5A.2: the dedicated session host page (live-share.html,
// js/live-share-host.js). It owns the room, the signaling socket and every player connection, and only
// one such page per browser profile may host (an exclusive Web Lock). No Toolbox page is open in these
// tests, so a connected player gets a working connection but no map. The surface boundary and the
// Battle Map publishing to this page are tested in live-share-surface-boundary.spec.js and
// live-share-battlemap-session.spec.js.
import { test, expect } from '@playwright/test';
import { RELAY } from '../helpers/live-share.js';
import { startRoom as startRoomOn, joinSeat, endSession } from '../helpers/battlemap-live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const HOST_PAGE = `/live-share?relay=${RELAY}`;

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  return errors;
}
const diagnostics = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());

// The Start button is disabled when this tab may not host. A browser delivers no click to a disabled
// button (not even Playwright's forced click), so to test start()'s own ownership guard, the button
// is re-enabled (test only) and clicked: the page's real click handler runs start(), which must refuse.
async function clickStartDespiteDisabled(page) {
  await expect(page.getByTestId('start-room')).toBeDisabled();
  await page.evaluate(() => {
    const button = document.querySelector('[data-testid="start-room"]');
    button.disabled = false;
    button.click();
  });
}
async function expectNoRoomStarted(page) {
  await page.waitForTimeout(500); // a room would show "Connecting to relay…" at once, then open
  await expect(page.getByTestId('host-status')).toHaveText('Not running');
  await expect(page.getByTestId('join-link')).toHaveText('');
  const d = await diagnostics(page);
  expect(d.signaling).toBe('idle');
  expect(d.snapshots).toBeNull(); // no senders, so no HostSession was set up
  expect(d.peers).toEqual({});
}

async function openHostPage(context) {
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto(HOST_PAGE);
  return { page, errors };
}

async function startRoom(host) {
  await expect(host.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
  return startRoomOn(host);
}

async function joinPlayer(browser, joinUrl) {
  const context = await browser.newContext();
  const player = await context.newPage();
  const errors = watchErrors(player);
  await player.goto(joinUrl);
  await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 20000 });
  await joinSeat(player, joinUrl); // 5B.2: the map arrives only after joining a seat
  return { context, player, errors };
}

test.describe('Live Share session host page (5A.2)', () => {
  test('hosts a room: link, a player connects over WebRTC (no map yet), End closes everything', async ({ browser }) => {
    const hostContext = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const { page: host, errors: hostErrors } = await openHostPage(hostContext);
    await expect(host).toHaveTitle("The DM's Toolbox: Live Share session");
    await expect(host.getByText('Show your Battle Map to your players in their own browsers.')).toBeVisible();
    await expect(host.getByTestId('host-detail')).toContainText("Keep this tab open while you play. If you reload it by mistake, the session comes back by itself; if you close it, players wait about a minute and then the session ends."); // 7C.2
    expect(await host.evaluate(() => window.name)).toBe('dmtoolbox-live-share');
    await expect(host.getByTestId('end-session')).toBeDisabled();

    const joinUrl = await startRoom(host);
    expect(joinUrl).toMatch(/\/liveshare-dev\?relay=.+#room=[A-Za-z0-9_-]{22,}$/);
    await expect(host.getByTestId('join-link')).toBeHidden();
    await host.getByTestId('reveal-link').click();
    await expect(host.getByTestId('join-link')).toBeVisible();
    await host.getByTestId('copy-link').click();
    await expect(host.getByTestId('copy-status')).toHaveText('Join link copied.');
    expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(joinUrl);
    await expect(host.getByTestId('start-room')).toBeDisabled();

    const p = await joinPlayer(browser, joinUrl);
    await expect(host.getByTestId('seat')).toHaveAttribute('data-state', 'claimed');
    await expect(host.getByTestId('seat-state')).toHaveText('Joined');
    await expect(host.getByTestId('player-count')).toHaveText('1 player joined');
    await expect.poll(async () => Object.values((await diagnostics(host)).peers)[0]?.dataChannelState).toBe('open');
    // No surface publishes yet: the player is connected but receives no map.
    await p.player.waitForTimeout(1000);
    await expect(p.player.getByTestId('map-section')).toBeHidden();
    const playerDiag = await diagnostics(p.player);
    expect(playerDiag.snapshots).toMatchObject({ snapshotsReceived: 0, snapshotsApplied: 0 });
    const hostDiag = await diagnostics(host);
    expect(hostDiag).toMatchObject({ owner: 'owner', signaling: 'ready', snapshots: { snapshotsSent: 0, peers: 1 } });
    expect(JSON.stringify(hostDiag)).not.toContain(joinUrl.split('#room=')[1]); // no room id in diagnostics

    // End: the player is told, the host is reset and can start again.
    await endSession(host);
    await expect(host.getByTestId('host-status')).toHaveText('Session ended');
    await expect(p.player.getByTestId('player-status')).toHaveText('The host ended the session.', { timeout: 10000 });
    await expect(host.getByTestId('player-count')).toHaveText('No players yet');
    await expect(host.getByTestId('start-room')).toBeEnabled();
    await expect(host.getByTestId('end-session')).toBeDisabled();
    await expect(host.getByTestId('join-link')).toBeHidden();
    const restarted = await startRoom(host);
    expect(restarted).not.toBe(joinUrl); // a fresh room

    expect(hostErrors).toEqual([]);
    expect(p.errors).toEqual([]);
    await hostContext.close();
    await p.context.close();
  });

  test('one host per browser profile: a second tab starts nothing until the first closes', async ({ browser }) => {
    const context = await browser.newContext();
    const first = await openHostPage(context);
    await startRoom(first.page);
    const second = await openHostPage(context);
    await expect(second.page.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');
    await expect(second.page.getByTestId('owner-status')).toHaveText(/Live Share is already open in another tab of this browser\. Switch to that tab/);
    await expect(second.page.getByTestId('start-room')).toBeHidden(); // no session controls in a second tab
    // The disabled button, and behind it start()'s own guard: neither starts a room.
    await clickStartDespiteDisabled(second.page);
    await expectNoRoomStarted(second.page);
    expect((await diagnostics(second.page)).owner).toBe('busy');
    expect(await second.page.evaluate(() => window.name)).not.toBe('dmtoolbox-live-share');

    // Another profile (a separate browser context) is a separate owner, as two browsers would be.
    const otherProfile = await browser.newContext();
    const other = await openHostPage(otherProfile);
    await expect(other.page.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    await otherProfile.close();

    // Closing the owner frees the lock: the waiting tab takes over (and still starts nothing itself).
    // The session is ended first: closing a RUNNING session leaves it to recover (7C.2), and a waiting
    // tab steps aside for it meanwhile (tested in live-share-host-recovery.spec.js).
    await endSession(first.page);
    await first.page.close();
    await expect(second.page.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner', { timeout: 10000 });
    await expect(second.page.getByTestId('owner-status')).toHaveText(/The other Live Share tab closed, so this tab runs Live Share now/);
    await expect(second.page.getByTestId('host-status')).toHaveText('Not running');
    await expect(second.page.getByTestId('start-room')).toBeEnabled();
    await startRoom(second.page);
    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    await context.close();
  });

  // Milestone 7C.2 replaces "reloading ends the room": the page takes its own session back, and the
  // player waits on its kept relay connection and gets its seat back on it.
  test('7C.2: reloading the host page recovers the session; the player waits and gets its seat back', async ({ browser }) => {
    const context = await browser.newContext();
    const host = await openHostPage(context);
    const joinUrl = await startRoom(host.page);
    const p1 = await joinPlayer(browser, joinUrl);
    await expect(p1.player.getByTestId('join-status')).toHaveText(/^Joined as /);
    const seatLine = await p1.player.getByTestId('join-status').textContent();

    // Reload: the browser still asks first (the session is live), but leaving no longer ends it.
    const asked = new Promise((resolve) =>
      host.page.once('dialog', async (d) => {
        resolve(d.type());
        await d.accept();
      })
    );
    await host.page.reload();
    expect(await asked).toBe('beforeunload');
    await expect(host.page.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 20000 });
    expect(await host.page.getByTestId('join-link').textContent()).toBe(joinUrl); // the same room
    const hostDiag = await diagnostics(host.page);
    expect(hostDiag.recovery.hostResumeSuccess).toBe(1);

    // The player: told the host was away, then given its seat back on the SAME relay connection.
    await expect(p1.player.getByTestId('player')).toHaveAttribute('data-state', 'connected', { timeout: 20000 });
    await expect(p1.player.getByTestId('join-status')).toHaveText(seatLine);
    const d = await diagnostics(p1.player);
    expect(d.recovery.hostAway).toBeGreaterThanOrEqual(1);
    expect(d.recovery.hostReturned).toBe(1);
    expect(d.transportsOpened).toBe(1);

    // Closing the page is not an End either: the player is told the DM's page is reconnecting.
    await host.page.close();
    await expect(p1.player.getByTestId('player')).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 10000 });
    await expect(p1.player.getByTestId('player-status')).toHaveText("The DM's Live Share page is reconnecting…");

    expect(host.errors).toEqual([]);
    expect(p1.errors).toEqual([]);
    await context.close();
    await p1.context.close();
  });

  // Milestone 7C.2: the production host opts into a recovery room (7B). Its resume token stays in the
  // page (sessionStorage) and never appears in the URL; closing the page leaves the room to the
  // relay's grace (host-away), and End ends it at once with the relay's `end`.
  test('7C.2 boundary: the production host registers a recovery room; closing it is host-away, End sends `end`', async ({ browser }) => {
    // Records this page's relay socket: the URL, frames sent and frames received (types and fields).
    const recordRelay = () => {
      window.__relay = { urls: [], sent: [], received: [] };
      const Real = window.WebSocket;
      window.WebSocket = class extends Real {
        constructor(url, ...rest) {
          super(url, ...rest);
          if (!String(url).includes('/rooms/')) return;
          window.__relay.urls.push(String(url));
          this.addEventListener('message', (e) => {
            try {
              window.__relay.received.push(JSON.parse(e.data));
            } catch {}
          });
          const send = this.send.bind(this);
          this.send = (data) => {
            window.__relay.sent.push(String(data));
            return send(data);
          };
        }
      };
    };
    const context = await browser.newContext();
    await context.addInitScript(recordRelay);
    const host = await openHostPage(context);
    const joinUrl = await startRoom(host.page);
    const hostRelay = await host.page.evaluate(() => window.__relay);
    expect(hostRelay.urls).toHaveLength(1);
    expect(hostRelay.urls[0]).toMatch(/\/rooms\/[A-Za-z0-9_-]{22,64}\?role=host&recover=1$/); // no token in the URL
    const registered = hostRelay.received.find((m) => m.type === 'registered');
    expect(Object.keys(registered).sort()).toEqual(['graceMs', 'resumeToken', 'type', 'version']);
    // The record is in this tab's sessionStorage only; localStorage holds no token.
    const storage = await host.page.evaluate(() => ({ session: sessionStorage.getItem('dmtoolbox.liveShare.hostRecovery.v1'), local: JSON.stringify(localStorage) }));
    expect(JSON.parse(storage.session).resumeToken).toBe(registered.resumeToken);
    expect(storage.local).not.toContain(registered.resumeToken);

    const playerContext = await browser.newContext();
    await playerContext.addInitScript(recordRelay);
    const player = await playerContext.newPage();
    const playerErrors = watchErrors(player);
    await player.goto(joinUrl);
    await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 20000 });
    await joinSeat(player, joinUrl);

    await host.page.close();
    await expect(player.getByTestId('player')).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 10000 });
    const types = (await player.evaluate(() => window.__relay.received)).map((m) => m.type);
    expect(types).toContain('host-away');
    expect(types).not.toContain('host-left');

    // End Session on a new host page (its own browser context: the closed page's marker would make a
    // tab of the same profile wait for it): storage first, then the relay is told `end`.
    const context2 = await browser.newContext();
    await context2.addInitScript(recordRelay);
    const host2 = await openHostPage(context2);
    await startRoom(host2.page);
    await endSession(host2.page);
    await expect.poll(() => host2.page.evaluate(() => window.__relay.sent.at(-1))).toBe('{"type":"end"}');
    expect(await host2.page.evaluate(() => sessionStorage.getItem('dmtoolbox.liveShare.hostRecovery.v1'))).toBeNull();

    expect(host.errors).toEqual([]);
    expect(host2.errors).toEqual([]);
    expect(playerErrors).toEqual([]);
    await context.close();
    await context2.close();
    await playerContext.close();
  });

  test('without Web Locks the page fails closed: it cannot host', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true });
    });
    const { page, errors } = await openHostPage(context);
    await expect(page.getByTestId('owner-status')).toHaveAttribute('data-state', 'unsupported');
    await expect(page.getByTestId('owner-status')).toHaveText(/This browser can't host Live Share/);
    await clickStartDespiteDisabled(page);
    await expectNoRoomStarted(page);
    expect((await diagnostics(page)).owner).toBe('unsupported');
    expect(errors).toEqual([]);
    await context.close();
  });
});
