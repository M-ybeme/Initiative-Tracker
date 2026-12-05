// Live Share Milestone 7C.2: the DM's Live Share page survives a reload of its own tab.
//
// On real peers (the test relay, WebRTC, the session page as host, the Battle Map as its surface):
//   - reload: the page takes the SAME room back with its sessionStorage record (relay resume token +
//     verifier-only admission state); players wait on their relay connection ("reconnecting") and take
//     their seats back by themselves; the open Battle Map offers its saved map again; no DM action;
//   - the record follows every change (resume token and seat credentials rotate), so a second and third
//     reload work too; password, lock, seat states, names and the next seat number survive;
//   - End is terminal: nothing to resume, the room is tombstoned, the old token revives nothing;
//   - a page that doesn't come back: players see the session expire (shortened grace, own relay);
//   - a second Live Share tab steps aside while the reloaded owner takes its session back;
//   - sessionStorage that throws or holds garbage never starts a room by itself.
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
} from '../helpers/battlemap-live-share.js';

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

const HOST_KEY = 'dmtoolbox.liveShare.hostRecovery.v1';
const MARKER_KEY = 'dmtoolbox.liveShare.recovering';
const SEAT_PREFIX = 'dmtoolbox.liveShare.seat.v1:';
const BARD = { id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true };
// DM-only: never in a player snapshot, before or after the recovery.
const LICH = { id: 't_lich', name: 'Secret Lich', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 300, y: 300, w: 50, h: 50, rot: 0, visibleToPlayers: false };
const MAP = '[data-testid="player-map"]';
const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const roomOf = (joinUrl) => new URLSearchParams(new URL(joinUrl).hash.slice(1)).get('room');

// Player instrumentation: relay sockets opened, presentation states seen (in order), data channel sends.
function instrumentPlayer() {
  window.__ws = 0;
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(...args) {
      super(...args);
      window.__ws += 1;
    }
  };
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
// Session page instrumentation: the ownership states this tab went through.
function recordOwnership() {
  window.__owner = [];
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('ls-owner');
    if (!el) return; // another page of the profile (the Battle Map, about:blank)
    const push = () => {
      if (window.__owner.at(-1) !== el.dataset.state) window.__owner.push(el.dataset.state);
    };
    push();
    new MutationObserver(push).observe(el, { attributes: true });
  });
}

async function openPlayer(browser, joinUrl) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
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
const state = (player) => player.getByTestId('player');
const panel = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());
const states = (player) => player.evaluate(() => window.__states);
const sockets = (player) => player.evaluate(() => window.__ws);
const sentCount = (player, type) => player.evaluate((t) => window.__sent.filter((x) => x === t).length, type);
const seatRecord = (player, joinUrl) => player.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), SEAT_PREFIX + roomOf(joinUrl));
const hostRecordText = (session) => session.evaluate((key) => sessionStorage.getItem(key), HOST_KEY);
const hostRecord = async (session) => JSON.parse(await hostRecordText(session));
const markerText = (page) => page.evaluate((key) => localStorage.getItem(key), MARKER_KEY);
const seatStates = (session) => session.locator('[data-testid="seat"]').evaluateAll((rows) => rows.map((r) => [r.dataset.seatId, r.querySelector('[data-testid="seat-label"]').textContent, r.dataset.state]));
const pingCount = (player) => player.locator(`${MAP} .ls-ping`).count();

// Reloads the session page (the browser asks first while a session runs) and waits for it to be live
// again on its recovered session.
async function reloadSession(session) {
  const asked = new Promise((resolve) =>
    session.once('dialog', async (d) => {
      resolve(d.type());
      await d.accept();
    })
  );
  await session.reload();
  expect(await asked).toBe('beforeunload');
  await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
}

async function dmWithMap(browser) {
  const dm = await openHost(browser);
  await dm.hostContext.addInitScript(recordOwnership);
  const mapUrl = await makeMap(dm.host);
  await importMap(dm.host, mapUrl, { tokens: [BARD, LICH] });
  await expect.poll(async () => (await hostSnapshot(dm.host))?.background, { timeout: 15000 }).not.toBeNull();
  return { ...dm, mapUrl, joinUrl: await startRoom(dm.session) };
}

test.describe('Live Share host refresh recovery (7C.2)', () => {
  test('central: reloading the Live Share page resumes the same room; three players wait, reclaim their own seats; the open Battle Map republishes; pings work', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const names = ['Aria', 'Brom', 'Cael'];
    const ids = {};
    for (const n of names) ids[n] = await addSeat(session, n);
    const players = {};
    for (const n of names) players[n] = await joinedPlayer(browser, joinUrl, n);
    for (const n of names) await expect(state(players[n].player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    await expect(session.getByTestId('player-count')).toHaveText('3 players joined');
    const before = {};
    for (const n of names) before[n] = await seatRecord(players[n].player, joinUrl);
    const snapshotBefore = await hostSnapshot(host);
    expect(snapshotBefore.tokens.map((t) => t.id)).toEqual(['t_bard']); // the Lich is DM-only
    const tokenBefore = (await hostRecord(session)).resumeToken;

    await reloadSession(session);

    // The same room: same link, Copy / Reveal unchanged.
    expect(await session.getByTestId('join-link').textContent()).toBe(joinUrl);
    await session.getByTestId('reveal-link').click();
    await expect(session.getByTestId('join-link')).toBeVisible();
    const d = await panel(session);
    expect(d.recovery).toMatchObject({ recovered: true, hostResumeAttempts: 1, hostResumeSuccess: 1, hostResumeFailure: 0, recoveryRecordPresent: true });
    expect(JSON.stringify(d)).not.toContain(roomOf(joinUrl));
    expect(JSON.stringify(d)).not.toContain(tokenBefore);

    // Every player: told the DM's page was away, back in its OWN seat on the same relay connection,
    // one rejoin-request, a rotated credential.
    for (const n of names) {
      const p = players[n].player;
      await expect(state(p)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
      await expect(p.getByTestId('join-status')).toHaveText(`Joined as ${n}`);
      expect(await states(p)).toContain('host-reconnecting');
      expect(await sockets(p)).toBe(1);
      expect(await sentCount(p, 'rejoin-request')).toBe(1);
      const after = await seatRecord(p, joinUrl);
      expect(after.seatId).toBe(ids[n]);
      expect(after.credential).not.toBe(before[n].credential);
    }
    await expect(session.getByTestId('player-count')).toHaveText('3 players joined');

    // The token rotated and was saved; the record follows the rotated credentials (verifiers only).
    const record = await hostRecord(session);
    expect(record.roomId).toBe(roomOf(joinUrl));
    expect(record.resumeToken).not.toBe(tokenBefore);
    for (const n of names) {
      const { credential } = await seatRecord(players[n].player, joinUrl);
      expect(record.admissionState.seats.find((s) => s.id === ids[n]).claim).toEqual({ credentialVerifier: sha256Hex(credential) });
      expect(await hostRecordText(session)).not.toContain(credential);
    }
    expect(await markerText(session)).toBeNull(); // cleared on success

    // The open Battle Map offered its saved map again by itself (no Save): the same content, the Lich
    // still absent; players have it live, image included.
    await expect.poll(async () => (await panel(session)).recovery.surfaceRepublishCount, { timeout: 15000 }).toBeGreaterThanOrEqual(1);
    const snapshotAfter = await hostSnapshot(host);
    expect({ ...snapshotAfter, revision: 0 }).toEqual({ ...snapshotBefore, revision: 0 });
    for (const n of names) {
      const p = players[n].player;
      await expect(p.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
      await expect(p.locator('[data-token-id="t_lich"]')).toHaveCount(0);
      await expect(p.locator('[data-token-id="t_bard"]')).toHaveCount(1);
    }
    const sent = (await sentText(host)).join('\n');
    expect(sent).not.toMatch(/t_lich|Secret Lich|visibleToPlayers/);
    await expect(host.getByTestId('save-map')).not.toHaveAttribute('data-state', 'dirty');

    // Pings work again, for everyone, and never on the DM's Battle Map; none replayed.
    const A = players.Aria.player;
    await A.locator(MAP).scrollIntoViewIfNeeded();
    await A.locator(MAP).click();
    await expect.poll(() => pingCount(players.Brom.player), { timeout: 10000 }).toBe(1);
    await expect(host.locator('.ls-ping')).toHaveCount(0);

    expect(hostErrors).toEqual([]);
    for (const n of names) expect(players[n].errors).toEqual([]);
    await hostContext.close();
    for (const n of names) await players[n].context.close();
  });

  test('two more reloads: token and credential rotations are saved each time; seats, names, the next seat, kick/reset/disable all carry over; an invalidated credential never comes back', async ({ browser }) => {
    test.setTimeout(240000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const aria = await addSeat(session, 'Aria');
    const brom = await addSeat(session, 'Brom');
    const cael = await addSeat(session, 'Cael');
    const dara = await addSeat(session, 'Dara');
    await renameSeat(session, brom, 'Bromwell');
    await seatAction(session, cael, 'disable');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const D = await joinedPlayer(browser, joinUrl, 'Dara');
    const daraRecord = await seatRecord(D.player, joinUrl);
    await D.context.close(); // Dara's seat stays reserved (claimed, disconnected)
    await expect(session.getByTestId('player-count')).toHaveText(/^1 player joined/, { timeout: 15000 });

    const tokens = [(await hostRecord(session)).resumeToken];
    const credentials = [(await seatRecord(A.player, joinUrl)).credential];
    for (let round = 1; round <= 2; round++) {
      await reloadSession(session);
      expect(await session.getByTestId('join-link').textContent()).toBe(joinUrl);
      await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
      await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
      await expect.poll(async () => (await seatRecord(A.player, joinUrl)).credential, { timeout: 10000 }).not.toBe(credentials.at(-1));
      credentials.push((await seatRecord(A.player, joinUrl)).credential);
      // The host's record now holds the newest token and Aria's newest verifier, never an older one.
      await expect.poll(async () => (await hostRecord(session)).admissionState.seats.find((s) => s.id === aria).claim, { timeout: 10000 }).toEqual({ credentialVerifier: sha256Hex(credentials.at(-1)) });
      const record = await hostRecord(session);
      expect(record.roomId).toBe(roomOf(joinUrl));
      expect(tokens).not.toContain(record.resumeToken);
      tokens.push(record.resumeToken);
      expect(await seatStates(session)).toEqual([
        [aria, 'Aria', 'claimed'],
        [brom, 'Bromwell', 'available'],
        [cael, 'Cael', 'disabled'],
        [dara, 'Dara', 'claimed-disconnected'],
      ]);
      await expect(session.getByTestId('player-count')).toHaveText('1 player joined · 1 disconnected seat');
    }
    expect(new Set(tokens).size).toBe(3);
    expect(new Set(credentials).size).toBe(3);
    expect(await sentCount(A.player, 'rejoin-request')).toBe(2);
    expect(await sockets(A.player)).toBe(1);

    // The next seat number survived: s5, never a reused id.
    expect(await addSeat(session, 'Eira')).toBe('s5');

    // Dara's reserved seat: her (never rotated) credential still reclaims it after two reloads.
    const D2ctx = await browser.newContext();
    await D2ctx.addInitScript(
      ([key, value]) => {
        if (!window.__seeded) sessionStorage.setItem(key, value);
        window.__seeded = true;
      },
      [SEAT_PREFIX + roomOf(joinUrl), JSON.stringify(daraRecord)]
    );
    const D2 = await D2ctx.newPage();
    await D2.goto(joinUrl);
    await expect(D2.getByTestId('join-status')).toHaveText('Joined as Dara', { timeout: 30000 });

    // Kick Aria after the recovery: her verifier leaves the record; a reload then can't bring it back.
    const [ariaBeforeKick] = [await seatRecord(A.player, joinUrl)];
    await seatAction(session, aria, 'kick');
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
    await expect.poll(async () => (await hostRecord(session)).admissionState.seats.find((s) => s.id === aria).claim, { timeout: 10000 }).toBeNull();
    await seatAction(session, dara, 'reset');
    await expect.poll(async () => (await hostRecord(session)).admissionState.seats.find((s) => s.id === dara).claim, { timeout: 10000 }).toBeNull();
    await reloadSession(session);
    const stale = await browser.newContext();
    await stale.addInitScript(
      ([key, value]) => {
        if (!window.__seeded) sessionStorage.setItem(key, value);
        window.__seeded = true;
      },
      [SEAT_PREFIX + roomOf(joinUrl), JSON.stringify(ariaBeforeKick)]
    );
    const S = await stale.newPage();
    await S.goto(joinUrl);
    await expect(S.getByTestId('player')).toHaveAttribute('data-state', 'seat-not-restored', { timeout: 30000 });
    await expect(session.getByTestId('player-count')).toHaveText('1 waiting to join'); // connected, not admitted

    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    await hostContext.close();
    await A.context.close();
    await D2ctx.close();
    await stale.close();
  });

  test('password and lock survive a reload: the existing player reclaims; new joins follow the restored password; Change and Remove work; no plaintext stored', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    const PASSWORD = 'Moonlit Ferret 42';
    await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    await setRoomPassword(session, PASSWORD);
    const A = await joinedPlayer(browser, joinUrl, 'Aria', { password: PASSWORD });
    await setRoomLocked(session, true);
    expect(await hostRecordText(session)).not.toContain(PASSWORD);

    await reloadSession(session);
    await expect(session.getByTestId('password-status')).toHaveAttribute('data-required', 'true');
    await expect(session.getByTestId('lock-status')).toHaveAttribute('data-locked', 'true');
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
    expect(await hostRecordText(session)).not.toContain(PASSWORD);

    // Locked: a new player can't join, even with the password.
    const B = await openPlayer(browser, joinUrl);
    await expect(B.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await expect(B.player.getByTestId('join-note')).toHaveText("The room is locked. The DM isn't letting new players join right now.");
    await setRoomLocked(session, false);
    expect(await chooseSeat(B.player, 'Brom', { password: 'wrong guess' })).toBe('That password is incorrect.');
    expect(await chooseSeat(B.player, 'Brom', { password: PASSWORD })).toBe('Joined as Brom');

    // Change, then Remove, after the recovery.
    await setRoomPassword(session, 'Second Secret 7');
    await addSeat(session, 'Cael');
    const C = await openPlayer(browser, joinUrl);
    await expect(C.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    expect(await chooseSeat(C.player, 'Cael', { password: PASSWORD })).toBe('That password is incorrect.');
    expect(await chooseSeat(C.player, 'Cael', { password: 'Second Secret 7' })).toBe('Joined as Cael');
    await removeRoomPassword(session);
    await addSeat(session, 'Dara');
    expect(await chooseSeat((await openPlayer(browser, joinUrl)).player, 'Dara')).toBe('Joined as Dara');
    expect(await hostRecordText(session)).not.toMatch(/Second Secret 7|Moonlit Ferret/);

    expect(hostErrors).toEqual([]);
    await hostContext.close();
    for (const p of [A, B, C]) await p.context.close();
  });

  test('a Battle Map closed before the reload: the room and the players recover, nothing is shared until the Battle Map is opened again', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 15000 });
    await host.close();
    const record = await hostRecordText(session);
    expect(record).not.toMatch(/background|tokens|assetId|t_bard|data:image/); // no publication kept

    await reloadSession(session);
    await expect(session.getByTestId('share-status')).toHaveText('Nothing is being shared. Open the Battle Map to share your saved map again.');
    await expect(state(A.player)).toHaveAttribute('data-state', /connected|joined-loading/, { timeout: 30000 });
    await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
    expect(await session.evaluate(() => window.LiveShareSessionHost.committedSnapshot())).toBeNull();
    expect((await panel(session)).recovery.surfaceRepublishCount).toBe(0);

    // Opening the Battle Map again publishes its saved map; the player gets it live.
    const host2 = await openBattleMap(hostContext, session, hostErrors);
    await expect.poll(async () => (await hostSnapshot(host2))?.background, { timeout: 20000 }).not.toBeNull();
    await expect(session.getByTestId('share-status')).toHaveAttribute('data-state', 'sharing', { timeout: 15000 });
    await expect(A.player.getByTestId('map-status')).toHaveText(/^Live — revision /, { timeout: 20000 });
    await expect(A.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    await expect(A.player.locator('[data-token-id="t_lich"]')).toHaveCount(0);

    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('during the grace: a reloaded player waits (no join form) and gets its seat back; a new player waits, then gets the normal join form and no map before joining', async ({ browser }) => {
    test.setTimeout(180000);
    const { hostContext, host, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    await addSeat(session, 'Brom');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    const sessionUrl = session.url();

    // The DM's page goes away (same tab, so its sessionStorage stays).
    session.once('dialog', (d) => d.accept());
    await session.goto('about:blank');
    await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 15000 });
    await expect(A.player.getByTestId('player-status')).toHaveText("The DM's Live Share page is reconnecting…");
    // The shared marker the page left (read from the Battle Map tab, same profile): timing only.
    const marker = await markerText(host);
    expect(Object.keys(JSON.parse(marker)).sort()).toEqual(['until', 'v']);
    expect(marker).not.toContain(roomOf(joinUrl));

    // A reloads meanwhile: straight to waiting, never the join form.
    await A.player.reload();
    await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 20000 });
    // A new player arrives meanwhile: waits too.
    const B = await openPlayer(browser, joinUrl);
    await expect(state(B.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 20000 });
    await B.player.waitForTimeout(1500);
    expect(await sentCount(A.player, 'rejoin-request')).toBe(0);
    expect(await sockets(A.player)).toBe(1);

    await session.goto(sessionUrl);
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 30000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    await expect(A.player.getByTestId('join-status')).toHaveText('Joined as Aria');
    expect(await states(A.player)).not.toContain('ready-to-join');
    expect(await sockets(A.player)).toBe(1);

    // B: the normal join form; nothing of the map before it joins.
    await expect(B.player.getByTestId('join-panel')).toBeVisible({ timeout: 20000 });
    await expect(state(B.player)).toHaveAttribute('data-state', 'ready-to-join');
    await B.player.waitForTimeout(1000);
    const early = await B.player.evaluate(() => window.__lsLog.map((m) => m.type));
    expect(early.filter((t) => /surface-snapshot|asset-|map-ping/.test(t))).toEqual([]);
    await expect(B.player.getByTestId('map-section')).toBeHidden();
    expect(await chooseSeat(B.player, 'Brom')).toBe('Joined as Brom');
    await expect(B.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 20000 });
    await expect(session.getByTestId('player-count')).toHaveText('2 players joined');

    expect(hostErrors).toEqual([]);
    expect(A.errors).toEqual([]);
    expect(B.errors).toEqual([]);
    await hostContext.close();
    await A.context.close();
    await B.context.close();
  });

  test('a second Live Share tab steps aside while the reloaded owner takes its session back; a stale marker only delays it', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    await context.addInitScript(recordOwnership);
    const errors = [];
    const owner = await openSessionPage(context, errors);
    const joinUrl = await owner.getByTestId('join-link').textContent();
    const second = await context.newPage();
    watchErrors(second, errors);
    await second.goto(`/live-share?relay=${RELAY}`);
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');

    await reloadSession(owner);
    expect(await owner.getByTestId('join-link').textContent()).toBe(joinUrl);
    // The second tab got the lock while the owner reloaded, saw the marker and gave it back.
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy', { timeout: 15000 });
    const seen = await second.evaluate(() => window.__owner);
    expect(seen).toContain('recovering-elsewhere');
    expect(seen).not.toContain('owner');
    expect(await second.getByTestId('join-link').textContent()).toBe('');
    expect((await panel(second)).signaling).toBe('idle');
    // Nothing secret crosses tabs: the shared marker is timing only, and gone after the recovery.
    expect(await markerText(second)).toBeNull();
    expect(await second.evaluate((k) => sessionStorage.getItem(k), HOST_KEY)).toBeNull();

    // A marker left behind (an owner that never came back): a new tab waits for it to run out, then owns.
    const lone = await browser.newContext();
    await lone.addInitScript((key) => {
      if (!sessionStorage.getItem('__seeded')) localStorage.setItem(key, JSON.stringify({ v: 1, until: Date.now() + 3000 }));
      sessionStorage.setItem('__seeded', '1');
    }, MARKER_KEY);
    const late = await lone.newPage();
    watchErrors(late, errors);
    await late.goto(`/live-share?relay=${RELAY}`);
    await expect(late.getByTestId('owner-status')).toHaveAttribute('data-state', 'recovering-elsewhere');
    await expect(late.getByTestId('owner-status')).toHaveText('Live Share is recovering in another tab. This tab waits and starts nothing.');
    await expect(late.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner', { timeout: 10000 });
    await expect(late.getByTestId('host-status')).toHaveText('Not running');

    expect(errors).toEqual([]);
    await context.close();
    await lone.close();
  });

  test('End after a recovery is terminal: record and marker gone, players ended, a reload is idle, the old token revives nothing', async ({ browser }) => {
    test.setTimeout(120000);
    const { hostContext, session, hostErrors, joinUrl } = await dmWithMap(browser);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await reloadSession(session);
    await expect(state(A.player)).toHaveAttribute('data-state', 'connected', { timeout: 30000 });
    const { resumeToken } = await hostRecord(session);

    await endSession(session);
    expect(await hostRecordText(session)).toBeNull();
    expect(await markerText(session)).toBeNull();
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 10000 });
    expect(await seatRecord(A.player, joinUrl)).toBeNull();

    await session.reload(); // nothing runs: no question asked
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    expect((await panel(session)).recovery.hostResumeAttempts).toBe(0);
    expect(await markerText(session)).toBeNull();

    // The old token, tried by hand against the relay: refused, the room stays ended.
    const code = await session.evaluate(
      ([relay, room, token]) =>
        new Promise((resolve) => {
          const ws = new WebSocket(`${relay}/rooms/${room}?role=host&resume=1`);
          ws.onopen = () => ws.send(JSON.stringify({ type: 'resume', token }));
          ws.onclose = (e) => resolve(e.code);
        }),
      [RELAY, roomOf(joinUrl), resumeToken]
    );
    expect([4403, 4410]).toContain(code);
    // The player's reload: the room is over.
    await A.player.reload();
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 20000 });

    expect(hostErrors).toEqual([]);
    await hostContext.close();
    await A.context.close();
  });

  test('sessionStorage that throws: the session runs, the page says refresh recovery is unavailable, and a reload ends it (never a new room by itself)', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    await context.addInitScript(recordHostSends);
    await context.addInitScript((key) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException('quota', 'QuotaExceededError');
        return real.call(this, k, v);
      };
    }, HOST_KEY);
    const errors = [];
    const session = await openSessionPage(context, errors);
    await expect(session.getByTestId('recovery-note')).toBeVisible();
    await expect(session.getByTestId('recovery-note')).toHaveText(/Refresh recovery unavailable/);
    const joinUrl = await session.getByTestId('join-link').textContent();
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    expect((await panel(session)).recovery).toMatchObject({ recoveryUnavailable: true, recoveryRecordPresent: false });
    expect((await panel(session)).recovery.recoverySaveFailures).toBeGreaterThan(0);

    await reloadSession(session).catch(() => {}); // it won't come back live: checked below
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'idle', { timeout: 15000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-ended', { timeout: 15000 });
    await expect(A.player.getByTestId('player-status')).toHaveText('The host ended the session.');
    expect(await session.getByTestId('join-link').textContent()).toBe('');
    expect((await panel(session)).signaling).toBe('idle');

    expect(errors).toEqual([]);
    await context.close();
    await A.context.close();
  });

  test('a corrupt or garbage recovery record is removed and never resumed; no room starts by itself', async ({ browser }) => {
    test.setTimeout(90000);
    const context = await browser.newContext();
    const errors = [];
    const session = await openSessionPage(context, errors, { start: false });
    const good = { v: 1, roomId: 'R'.repeat(22), resumeToken: 'a'.repeat(43), graceMs: 60000, savedAt: Date.now(), admissionState: { v: 1, nextSeat: 1, locked: false, passwordVerifier: null, seats: [] } };
    const bad = {
      'invalid JSON': '{"v":1,',
      'wrong version': JSON.stringify({ ...good, v: 2 }),
      'invalid room id': JSON.stringify({ ...good, roomId: 'x' }),
      'invalid token': JSON.stringify({ ...good, resumeToken: 'short' }),
      'malformed admissionState': JSON.stringify({ ...good, admissionState: { v: 1, seats: 'no' } }),
      oversized: JSON.stringify({ ...good, pad: 'x'.repeat(40000) }),
    };
    for (const [name, raw] of Object.entries(bad)) {
      await session.evaluate(([k, v]) => sessionStorage.setItem(k, v), [HOST_KEY, raw]);
      await session.reload();
      await expect(session.getByTestId('owner-status'), name).toHaveAttribute('data-state', 'owner');
      await expect(session.getByTestId('host-status'), name).toHaveAttribute('data-state', 'recovery-failed');
      await expect(session.getByTestId('host-status')).toHaveText('Could not recover the previous Live Share session.');
      expect(await hostRecordText(session), name).toBeNull();
      const d = await panel(session);
      expect(d.recovery.hostResumeAttempts, name).toBe(0);
      expect(d.signaling, name).toBe('idle');
      await expect(session.getByTestId('start-room')).toBeEnabled();
    }
    expect(errors).toEqual([]);
    await context.close();
  });
});

// The relay's grace, shortened: its own relay in this worker.
test.describe('Live Share host refresh recovery: expiry (7C.2)', () => {
  const GRACE_MS = 3000;
  let relay;
  let relayUrl;
  test.beforeAll(async () => {
    // ES modules (the package is CommonJS): loaded at run time.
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

  test('the DM page does not come back in time: players go from reconnecting to expired (record cleared); the late page fails to recover and starts nothing', async ({ browser }) => {
    test.setTimeout(120000);
    const context = await browser.newContext();
    const errors = [];
    const session = await context.newPage();
    watchErrors(session, errors);
    const sessionUrl = `/live-share?relay=${relayUrl}`;
    await session.goto(sessionUrl);
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    const joinUrl = await startRoom(session);
    await addSeat(session, 'Aria');
    const A = await joinedPlayer(browser, joinUrl, 'Aria');
    await expect(state(A.player)).toHaveAttribute('data-state', /connected|joined-loading/);

    session.once('dialog', (d) => d.accept());
    await session.goto('about:blank'); // away, same tab: the record stays in its sessionStorage
    await expect(state(A.player)).toHaveAttribute('data-state', 'host-reconnecting', { timeout: 10000 });
    await expect(state(A.player)).toHaveAttribute('data-state', 'session-expired', { timeout: GRACE_MS + 10000 });
    await expect(A.player.getByTestId('player-status')).toHaveText("The DM's Live Share page didn't come back, so the session ended.");
    expect(await seatRecord(A.player, joinUrl)).toBeNull();
    await A.player.waitForTimeout(2000);
    expect(await sockets(A.player)).toBe(1); // no retry loop after the expiry
    expect((await states(A.player)).at(-1)).toBe('session-expired');

    // The DM comes back late: the relay refuses; the page says so and starts nothing.
    await session.goto(sessionUrl);
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'recovery-failed', { timeout: 20000 });
    await expect(session.getByTestId('host-status')).toHaveText('Could not recover the previous Live Share session.');
    expect(await hostRecordText(session)).toBeNull();
    expect(await markerText(session)).toBeNull();
    const d = await panel(session);
    expect(d.recovery).toMatchObject({ hostResumeAttempts: 1, hostResumeSuccess: 0, hostResumeFailure: 1 });
    expect(d.signaling).not.toBe('ready');
    await expect(session.getByTestId('start-room')).toBeEnabled();
    // The player's reload: no reclaim, the room is gone.
    await A.player.reload();
    await expect(state(A.player)).not.toHaveAttribute('data-state', /connected|reconnecting|host-reconnecting/, { timeout: 20000 });

    expect(errors).toEqual([]);
    expect(A.errors).toEqual([]);
    await context.close();
    await A.context.close();
  });
});
