// Shared helpers for the Battle Map Live Share browser specs, in the production topology (Milestone
// 5A.4): the Live Share session page (live-share.html, which owns the room and every connection) and
// the Battle Map (which publishes its saved map to it over the surface boundary) in one browser
// profile, and a player (liveshare-dev.html) in another, through the local relay. With send logs,
// generated maps and token art, the Battle Map's own JSON import, and its save (Ctrl+S).
//
// The specs keep calling the Battle Map page `host`; the helpers below that concern the room, the
// senders or what players are sent (startAndJoin, hostSnapshot, diagnostics, sentText, sentMetas) act
// on its session page, found with sessionOf(host).
//
// Milestone 5B.2: a connected player sees nothing until it joins a seat. joinSeat(player, joinUrl)
// adds a seat on that room's session page and joins it from the player page, as a DM and a player
// would; startRoom remembers which session page each join link belongs to.
import { expect } from '@playwright/test';
import { RELAY } from './live-share.js';

// The Battle Map as any DM opens it: no Live Share flag.
export const HOST_PAGE = `/battlemap?relay=${RELAY}`;
export const SESSION_PAGE = `/live-share?relay=${RELAY}`;
const sessionPages = new WeakMap(); // Battle Map page -> its session page
export const sessionOf = (page) => sessionPages.get(page) || null;
export const VIEW_SCALE = 0.6;
export const SECRET = { x: 500, y: 200, w: 100, h: 100 }; // under the cover shape below
export const COVER = { x: 480, y: 180, w: 140, h: 140 };

export function watchErrors(page, errors = []) {
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()} (${m.location().url})`);
  });
  return errors;
}

// Host: log every data-channel send (text as-is; binary as its size and first bytes).
export function recordHostSends() {
  const send = RTCDataChannel.prototype.send;
  window.__lsSent = [];
  window.__lsChannels = [];
  window.__lsOnSend = null;
  RTCDataChannel.prototype.send = function (data) {
    if (!window.__lsChannels.includes(this)) window.__lsChannels.push(this);
    if (typeof data === 'string') window.__lsSent.push(data);
    else {
      const bytes = new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer);
      window.__lsSent.push({ binary: bytes.length, head: Array.from(bytes.subarray(0, 48)) });
    }
    const result = send.call(this, data);
    if (window.__lsOnSend) window.__lsOnSend(data);
    return result;
  };
}

// Player: log the order of arriving messages, and track object URLs.
export function recordPlayerTraffic() {
  window.__lsLog = [];
  window.__lsUrls = { created: new Set(), revoked: new Set() };
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (b) => {
    const u = create(b);
    window.__lsUrls.created.add(u);
    return u;
  };
  URL.revokeObjectURL = (u) => {
    window.__lsUrls.revoked.add(u);
    revoke(u);
  };
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new PC(...args);
    // The player's channel is kept for tests that send the host raw protocol messages.
    pc.addEventListener('datachannel', (e) => (window.__lsPlayerChannel = e.channel));
    pc.addEventListener('datachannel', (e) =>
      e.channel.addEventListener('message', (m) => {
        if (typeof m.data === 'string') {
          const msg = JSON.parse(m.data);
          window.__lsLog.push({ type: msg.type, revision: msg.revision, kind: msg.asset && msg.asset.kind, assetId: msg.asset ? msg.asset.assetId : msg.assetId, reason: msg.reason, accepted: msg.accepted });
        } else window.__lsLog.push({ type: 'chunk' });
      })
    );
    return pc;
  };
  // When did structured state first appear, and was a background image already there?
  document.addEventListener('DOMContentLoaded', () => {
    const svg = document.querySelector('[data-testid="player-map"]');
    new MutationObserver(() => {
      if (!window.__lsFirstRender && svg.querySelector('.ls-token')) {
        window.__lsFirstRender = { tokens: svg.querySelectorAll('.ls-token').length, background: !!svg.querySelector('.ls-background-image') };
      }
    }).observe(svg, { childList: true, subtree: true });
  });
}

// What players are sent now: the session page's committed Battle Map snapshot (host-assigned
// revisions), or null. For a page without a session page, the Battle Map's own saved projection.
export const hostSnapshot = (page) =>
  sessionOf(page) ? sessionOf(page).evaluate(() => window.LiveShareSessionHost.committedSnapshot()) : page.evaluate(() => window.BattleMapLiveShare.getPlayerSafeState());
// The Battle Map's own saved projection (its local revisions), whatever was offered.
export const battleMapSnapshot = (page) => page.evaluate(() => window.BattleMapLiveShare.getPlayerSafeState());
const panelDiagnostics = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());
// A Battle Map page's diagnostics: its session page's (senders, boundary, store), plus the Battle Map's
// own prepared assets. Any other page: its own panel.
export const diagnostics = async (page) => {
  const session = sessionOf(page);
  if (!session) return panelDiagnostics(page);
  return { ...(await panelDiagnostics(session)), preparedAssets: await page.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics()) };
};
// Everything the session page sent players (recordHostSends runs in every page of the DM's profile).
export const sentText = (page) => (sessionOf(page) || page).evaluate(() => window.__lsSent.filter((m) => typeof m === 'string'));
export const sentMetas = async (page) => (await sentText(page)).map((t) => JSON.parse(t)).filter((m) => m.type === 'asset-meta');
// The Battle Map snapshots players were sent (protocol v1 surface-snapshot messages, as sent).
export const sentSnapshots = async (page) => (await sentText(page)).map((t) => JSON.parse(t)).filter((m) => m.type === 'surface-snapshot');

// A generated map image, as a data URL: green left half, blue right half, and the secret.
export function makeMap(page, { width = 800, height = 600, noise = false } = {}) {
  return page.evaluate(
    ({ width, height, noise, SECRET }) => {
      const c = Object.assign(document.createElement('canvas'), { width, height });
      const g = c.getContext('2d');
      if (noise) {
        const d = g.createImageData(width, height);
        crypto.getRandomValues(d.data.subarray(0, Math.min(d.data.length, 65536)));
        for (let i = 65536; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, Math.min(d.data.length, i + 65536)));
        for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255;
        g.putImageData(d, 0, 0);
        return c.toDataURL('image/jpeg', 0.92);
      }
      g.fillStyle = '#208040';
      g.fillRect(0, 0, width / 2, height);
      g.fillStyle = '#204080';
      g.fillRect(width / 2, 0, width / 2, height);
      for (let y = 0; y < SECRET.h; y += 10) {
        for (let x = 0; x < SECRET.w; x += 10) {
          g.fillStyle = (x + y) % 20 === 0 ? '#ff00ff' : '#ffffff';
          g.fillRect(SECRET.x + x, SECRET.y + y, 10, 10);
        }
      }
      return c.toDataURL('image/png');
    },
    { width, height, noise, SECRET }
  );
}

// A small, distinctive token image (orange with a white bar) as PNG bytes.
export async function makeTokenPng(page) {
  const b64 = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
    const g = c.getContext('2d');
    g.fillStyle = '#ff8000';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 28, 64, 8);
    return c.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(b64, 'base64');
}

// 2.3.27: players see the last saved map, so DM changes here are followed by a save (Ctrl+S).
export async function save(page) {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-map')).not.toHaveAttribute('data-state', /dirty|saving/, { timeout: 15000 });
}

// Opens a sidebar accordion panel and waits for it to finish animating. Opening one panel collapses
// the others over ~350ms, and a collapsing panel still counts as visible, so checking visibility
// mid-animation and skipping the click leaves the panel closing under the next action.
export async function openPanel(page, panelId) {
  const settled = () => expect(page.locator('#bmAccordion .collapsing')).toHaveCount(0);
  await settled();
  if (!(await page.locator(`#${panelId}`).evaluate((el) => el.classList.contains('show')))) await page.locator(`[data-bs-target="#${panelId}"]`).click();
  await expect(page.locator(`#${panelId}`)).toHaveClass(/(^|\s)show(\s|$)/);
  await settled();
}

export async function importMap(page, mapDataUrl, { tokens, fogShapes = [{ id: 'fs_cover', type: 'rect', ...COVER, rot: 0, mode: 'cover', color: '#000000' }], fog = undefined }) {
  const data = {
    fog,
    map: { imgSrc: mapDataUrl },
    mapTransform: { scale: 1, x: 0, y: 0 },
    grid: { size: 50, unitsPerCell: 5, color: '#6aa5ff', alpha: 0.35, show: true, offsetX: 0, offsetY: 0 },
    view: { x: 0, y: 0, scale: VIEW_SCALE },
    tokens,
    fogState: { enabled: true, mode: 'cover', brush: 80 },
    fogShapes,
  };
  await openPanel(page, 'accSession');
  await page.locator('#importJsonFile').setInputFiles({ name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.getByTestId('save-map')).toHaveAttribute('data-state', 'dirty', { timeout: 15000 }); // imported (a draft)
  await save(page);
  const visible = tokens.filter((t) => t.visibleToPlayers !== false).length;
  // The Battle Map's own saved state; with a room open, also what the session page now sends players.
  const snapshots = [battleMapSnapshot];
  if (sessionOf(page) && (await sessionOf(page).getByTestId('end-session').isEnabled())) snapshots.push(hostSnapshot);
  for (const snapshot of snapshots) {
    await expect.poll(async () => (await snapshot(page))?.map.width, { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await snapshot(page)).tokens.length).toBe(visible);
  }
}

// Screen position (CSS px) of a world point, from the imported view (x 0, y 0, scale VIEW_SCALE).
export async function screenOf(page, wx, wy) {
  const box = await page.locator('#uiLayer').boundingBox();
  return { x: box.x + wx * VIEW_SCALE, y: box.y + wy * VIEW_SCALE };
}

// Right-clicks the token at a world point and picks a context-menu command; returns the item's text.
export async function tokenMenu(page, world, cmd) {
  const at = await screenOf(page, world.x, world.y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const item = page.locator(`#ctxMenu [data-cmd="${cmd}"]`);
  const text = await item.textContent();
  await item.click();
  return text;
}

export async function addPresetToken(page, label) {
  await openPanel(page, 'accTokens');
  await page.locator('#tokenPreset').selectOption({ label });
  await page.locator('#addPreset').click();
}

// Starts the room on a session page (if it isn't running yet) and returns the join link.
const roomSessions = new Map(); // join link -> its session page
export async function startRoom(session) {
  if (await session.getByTestId('start-room').isEnabled()) {
    await session.getByTestId('start-room').click();
    await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'live', { timeout: 15000 });
  }
  const joinUrl = await session.getByTestId('join-link').textContent();
  roomSessions.set(joinUrl, session);
  return joinUrl;
}

// ---- Seats and joining (5B.2) ----------------------------------------------------------------------
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The DM adds a seat on the session page; returns its id.
export async function addSeat(session, name) {
  await session.getByTestId('seat-name').fill(name);
  await session.getByTestId('add-seat').click();
  const row = seatRow(session, name);
  await expect(row).toHaveCount(1);
  return row.getAttribute('data-seat-id');
}
// A seat's card on the session page, by its exact name.
export const seatRow = (session, name) => session.getByTestId('seat').filter({ has: session.getByTestId('seat-label').filter({ hasText: new RegExp(`^${escapeRe(name)}$`) }) });
// The DM's controls for a seat on the session page ('rename' | 'enable' | 'disable' | 'kick' | 'reset').
export const seatButton = (session, seatId, action) => session.locator(`[data-testid="seat"][data-seat-id="${seatId}"] button[data-action="${action}"]`);
// 5C: the DM's seat action, confirming it when the page asks (kick; reset or disable of a claimed seat).
export async function seatAction(session, seatId, action) {
  await seatButton(session, seatId, action).click();
  const dialog = session.getByTestId('confirm-dialog');
  if (await dialog.isVisible()) await dialog.getByTestId('confirm-ok').click();
  await expect(dialog).toBeHidden();
}
// Renames a seat with its inline editor.
export async function renameSeat(session, seatId, name) {
  await seatButton(session, seatId, 'rename').click();
  const row = session.locator(`[data-testid="seat"][data-seat-id="${seatId}"]`);
  await row.getByTestId('rename-input').fill(name);
  await row.getByTestId('rename-save').click();
  await expect(row.getByTestId('rename-input')).toBeHidden();
}
// The room password (5C: Set / Change Password opens an editor; Save sets it), and removing it.
export async function setRoomPassword(session, password) {
  await session.getByTestId('set-password').click();
  await session.getByTestId('room-password').fill(password);
  await session.getByTestId('save-password').click();
  await expect(session.getByTestId('password-status')).toHaveAttribute('data-required', 'true');
}
export async function removeRoomPassword(session) {
  await session.getByTestId('clear-password').click();
  await expect(session.getByTestId('password-status')).toHaveAttribute('data-required', 'false');
}
// Locks or unlocks the room (5C: the Lock Room / Unlock Room button).
export async function setRoomLocked(session, locked) {
  if ((await session.getByTestId('lock-status').getAttribute('data-locked')) !== String(locked)) await session.getByTestId('lock-room').click();
  await expect(session.getByTestId('lock-status')).toHaveAttribute('data-locked', String(locked));
}
// End Session, confirmed (5C asks first).
export async function endSession(session) {
  await session.getByTestId('end-session').click();
  await session.getByTestId('confirm-dialog').getByTestId('confirm-ok').click();
  await expect(session.getByTestId('host-status')).toHaveAttribute('data-state', 'ended');
}
// The player's presentation state on the join flow (5B.3: data-state on the player section).
export const playerState = (player) => player.getByTestId('player').getAttribute('data-state');
// The player picks a seat by name in the join form (with a password if given), presses Join Room and
// waits for the host's answer. Returns the joined line ("Joined as …") or the refusal shown.
export async function chooseSeat(player, name, { password } = {}) {
  const option = player.getByTestId('join-seat').locator('option').filter({ hasText: new RegExp(`^${escapeRe(name)}$`) });
  await expect(option).toHaveCount(1, { timeout: 15000 });
  await expect(option).toBeEnabled({ timeout: 15000 });
  await player.getByTestId('join-seat').selectOption({ label: name });
  if (password !== undefined) await player.getByTestId('join-password').fill(password);
  await expect(player.getByTestId('join-room')).toBeEnabled({ timeout: 15000 });
  await player.getByTestId('join-room').click();
  await expect(player.getByTestId('player')).not.toHaveAttribute('data-state', 'joining', { timeout: 15000 });
  const joined = ['joined-loading', 'connected'].includes(await playerState(player));
  return (joined ? player.getByTestId('join-status') : player.getByTestId('join-error')).textContent();
}
let seatCount = 0;
// A player connected to the room behind joinUrl joins a new seat (added on that room's session page).
export async function joinSeat(player, joinUrl, { name = `Seat ${++seatCount}`, password } = {}) {
  const session = roomSessions.get(joinUrl);
  if (!session) throw new Error('joinSeat: start the room with startRoom() first');
  await addSeat(session, name);
  await expect(chooseSeat(player, name, { password })).resolves.toBe(`Joined as ${name}`);
  return name;
}

// The room on the Battle Map's session page (started if needed), and a player joining it.
export async function startAndJoin(browser, host) {
  const joinUrl = await startRoom(sessionOf(host) || host);
  const playerContext = await browser.newContext();
  await playerContext.addInitScript(recordPlayerTraffic);
  const player = await playerContext.newPage();
  const playerErrors = watchErrors(player);
  await player.goto(joinUrl);
  await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 20000 });
  await joinSeat(player, joinUrl);
  return { playerContext, player, playerErrors };
}

// The DM's browser profile: the session page (room started unless start is false), then the Battle Map.
// hostErrors collects the errors of both pages. session: false opens the Battle Map alone (no Live Share).
export async function openHost(browser, page = HOST_PAGE, { start = true, session: withSession = true } = {}) {
  const hostContext = await browser.newContext();
  await hostContext.addInitScript(recordHostSends);
  const hostErrors = [];
  if (!withSession) {
    const host = await hostContext.newPage();
    watchErrors(host, hostErrors);
    await host.goto(page);
    await host.waitForFunction(() => window.BattleMapLiveShare);
    return { hostContext, host, hostErrors, session: null };
  }
  const session = await openSessionPage(hostContext, hostErrors, { start });
  const host = await openBattleMap(hostContext, session, hostErrors, page);
  return { hostContext, host, hostErrors, session };
}

export async function openSessionPage(context, errors = [], { start = true } = {}) {
  const session = await context.newPage();
  watchErrors(session, errors);
  await session.goto(SESSION_PAGE);
  await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
  if (start) await startRoom(session);
  return session;
}

// Another Battle Map tab in the same profile, publishing to the same session page.
export async function openBattleMap(context, session, errors = [], page = HOST_PAGE) {
  const host = await context.newPage();
  watchErrors(host, errors);
  await host.goto(page);
  await host.waitForFunction(() => window.BattleMapLiveShare);
  sessionPages.set(host, session);
  return host;
}

// The Battle Map's Live Share panel state ('not-running' | 'active' | 'inactive' | 'incompatible').
export const liveShareState = (host) => host.getByTestId('bm-live-share-status');
// 2.4.1: the Battle Map's Live Share panel (the status above the embedded Live Share page, and "Publish
// from this tab", are inside it). Opening it also loads the embedded page, which defers to a Live Share
// page already open in another tab.
export async function openLiveSharePanel(host) {
  if ((await host.getByTestId('open-live-share').getAttribute('aria-expanded')) !== 'true') await host.getByTestId('open-live-share').click();
  await expect(host.getByTestId('live-share-drawer')).toBeVisible();
}
export async function closeLiveSharePanel(host) {
  if ((await host.getByTestId('open-live-share').getAttribute('aria-expanded')) === 'true') await host.getByTestId('close-live-share').click();
  await expect(host.getByTestId('live-share-drawer')).toBeHidden();
}
// "Publish from this tab", from the panel, which is closed again after.
export async function claimPublisher(host) {
  await openLiveSharePanel(host);
  await host.getByTestId('bm-claim-publisher').click();
  await closeLiveSharePanel(host);
}

// Decode the background the player is showing and read pixels from it (in background pixels).
export function playerBackgroundPixels(player, points) {
  return player.evaluate(async (points) => {
    const img = document.querySelector('[data-testid="player-map"] .ls-background-image');
    const href = img.getAttribute('href');
    const bitmap = await createImageBitmap(await (await fetch(href)).blob());
    const c = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const g = c.getContext('2d');
    g.drawImage(bitmap, 0, 0);
    const read = ({ x, y, w = 1, h = 1 }) => {
      const d = g.getImageData(x, y, w, h).data;
      const px = [];
      for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
      return px;
    };
    return { width: bitmap.width, height: bitmap.height, pixels: points.map(read) };
  }, points);
}

export const near = (px, rgb, tol = 24) => px.every((v, i) => Math.abs(v - rgb[i]) <= tol);
