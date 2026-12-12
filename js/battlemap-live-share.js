/**
 * Live Share on the Battle Map (Milestone 5A.4): the Battle Map's publisher to the Live Share session
 * page (live-share.html, js/live-share-host.js), over the surface boundary
 * (docs/live-share-session-host-architecture.md §6, §14).
 *
 * The session page owns the room, signaling, every player connection, the senders and the session's
 * lifetime. This file owns none of that: it creates no room, socket, peer connection or data channel,
 * and sends nothing to players. It only offers the Battle Map's player-safe publication to the session
 * page (createSurfacePublisher), answers its requests for asset bytes, and shows the DM the state of
 * Live Share. So the Battle Map can close or reload while the room, the players and the last published
 * map stay with the session page.
 *
 * What is published stays the Battle Map's policy (2.3.27): only the last SAVED map, never the
 * working draft. This file reads the seam (window.BattleMapLiveShare), never Battle Map state:
 *   getPlayerSafeState()        the saved map's allowlisted projection (the seam's local revisions are
 *                               dropped: the session page assigns the revisions players see)
 *   onShareableStateChanged()   a save was published: offer it
 *   getAsset() / getAssetMeta() player-safe asset bytes / metadata by content-derived id
 *   hasPublishedState()         whether there is a saved map at all
 *   setLiveShareActive()        assets (background composite, custom token art) are prepared only
 *                               while a session runs; turning it on republishes the saved record
 *   isLiveShareReady() / onLiveShareReady()
 *                               the published state was made with its assets in this session: only
 *                               then is it offered (never one published before the session, without
 *                               assets, or one whose saved map turned out unreadable)
 *   getView() / onViewChange()  the DM's current view, for drawing player pings at their world point
 *
 * Duplicate Battle Map tabs follow the session page's role rule (session-host-boundary.js): one tab
 * publishes; the others save locally without updating players, and "Publish from this tab" claims the
 * role (the claimed tab then offers its last saved map, never unsaved edits).
 *
 * The Live Share panel (2.4.1): the Battle Map's "Live Share" button (next to Save) opens a panel that
 * holds the Live Share page itself, live-share.html?embedded=1, in a same-origin iframe made on first
 * open (embedded mode changes only how that page looks). That page stays the session host: it owns
 * the room, the Web Lock and its recovery record exactly as in its own tab, and this file still talks
 * to it only over the surface boundary. Closing the panel only hides it (out of view and inert, never
 * display:none, never removed or navigated), so the session and the players carry on. Opening the panel
 * starts nothing: the DM presses Start Session in it. If this tab has a host recovery record (its
 * embedded host was live when the Battle Map reloaded), the frame is made at once, closed, so the
 * session comes back without the DM opening the panel. /live-share still works as its own tab; whichever
 * page holds the Web Lock hosts, and the other says Live Share is open elsewhere.
 *
 * Above the embedded page the panel says what players get from THIS tab (5C): whether Live Share runs,
 * how many players joined, whether this tab is the one sharing, and whether players have the last save
 * (unsaved edits stay private). Closed, the button itself shows that in short ("2 players · Sharing").
 *
 * Player pings (2.4.1): a ping the session host accepted reaches the active Battle Map tab only
 * (player-ping), drawn over the map at its world point with the seat name the host gave, for about
 * three seconds (ping-layer.js, as players see it). Never kept, saved or replayed.
 *
 * Development query parameters, passed on to the embedded Live Share page:
 *   ?relay=ws://host:port  ?forceRelay=1  ?iceTimeoutMs=20000   ?liveshare=1 (show the status at once)
 */
import { createSurfacePublisher } from './modules/live-share/surface-publisher.js';
import { fromProjection, BATTLE_MAP_SURFACE, BATTLE_MAP_SURFACE_VERSION } from './modules/live-share/battlemap-publication.js';
import { HOST_RECOVERY_KEY } from './modules/live-share/host-recovery-store.js';
import { createPingLayer } from './modules/live-share/ping-layer.js';
import { createLiveSharePanel } from './modules/live-share/live-share-panel.js';

const params = new URLSearchParams(location.search);
const REJECTION_TEXT = {
  'no-session': 'Live Share is not running.',
  inactive: 'another Battle Map tab is publishing.',
  incompatible: 'the Live Share page is a different version: reload both pages.',
  stale: 'a newer save was already sent.',
  invalid: 'the saved map could not be shared.',
  limit: 'the saved map is too large to share.',
  'asset-invalid': 'a map image failed its check.',
  superseded: 'a newer save replaced it.',
};

// The embedded Live Share page's address: the same page as /live-share, in embedded presentation.
function embeddedUrl() {
  const url = new URL(location.pathname.endsWith('.html') ? 'live-share.html' : 'live-share', location.href);
  url.searchParams.set('embedded', '1');
  for (const key of ['relay', 'forceRelay', 'iceTimeoutMs']) if (params.has(key)) url.searchParams.set(key, params.get(key));
  return url.href;
}

// Whether this tab's embedded host left a recovery record (its presence only; never read).
function hasHostRecoveryRecord() {
  try {
    return globalThis.sessionStorage.getItem(HOST_RECOVERY_KEY) !== null;
  } catch {
    return false;
  }
}

const drawer = document.getElementById('liveShareDrawer');
const toggle = document.getElementById('liveShareBtn');
const panel = drawer && toggle
  ? createLiveSharePanel({ drawer, toggle, closeButton: document.getElementById('liveShareClose'), src: embeddedUrl, doc: document, win: window })
  : null;
if (panel && hasHostRecoveryRecord()) panel.mount(); // the embedded session comes back after a reload
if (window.BattleMapLiveShare) initLiveShare(window.BattleMapLiveShare);

function initLiveShare(seam) {
  let ui = null;
  let running = false;
  const pings = createDmPings(seam);

  // The saved map, as offered to the session page: revisionless content plus its assets' metadata.
  // Null until it is ready for the running session (prepared with its assets), or when nothing is saved.
  function currentPublication() {
    if (!seam.isLiveShareReady()) return null;
    const snapshot = seam.getPlayerSafeState();
    if (!snapshot) return null;
    const structured = fromProjection(snapshot);
    const ids = [structured.background && structured.background.assetId, ...structured.tokens.map((t) => t.assetId)].filter(Boolean);
    const assets = [];
    for (const id of new Set(ids)) {
      const meta = seam.getAssetMeta(id);
      if (!meta) return null; // referenced but not held: never offer a publication that can't complete
      assets.push(meta);
    }
    return { structured, assets };
  }

  const publisher = createSurfacePublisher({
    surface: BATTLE_MAP_SURFACE,
    surfaceVersion: BATTLE_MAP_SURFACE_VERSION,
    getPublication: currentPublication,
    // A saved map counts even while its assets are being prepared, but not one that can't be read.
    hasPublication: () => seam.hasPublishedState() && seam.savedMapProblem() !== 'unreadable',
    getAsset: (id) => seam.getAsset(id),
    onStatus: (status) => {
      followSession(status.running);
      render(status);
    },
    // Only reaches the active tab of a running session (the publisher checks), whatever the panel shows.
    onPing: (ping) => pings.show(ping),
  });

  // Asset preparation follows the session: on while one runs, off when it ends. Once the saved map is
  // ready (published with its assets), it is offered.
  function followSession(nowRunning) {
    if (nowRunning === running) return;
    running = nowRunning;
    seam.setLiveShareActive(running);
    if (!running) pings.clear();
  }

  // Each save published while ready is offered once; inactive tabs don't offer (at most they tell the
  // session page, once, that they have a map).
  const offerIfReady = () => {
    if (seam.isLiveShareReady()) publisher.publish();
    else render(publisher.status());
  };
  seam.onLiveShareReady(offerIfReady);
  seam.onShareableStateChanged(offerIfReady);

  publisher.start();
  render(publisher.status());
  // The saved map's own state (loading, unreadable) changes without an event: refresh the status.
  setInterval(() => render(publisher.status()), 1000);

  function render(status) {
    const heardHost = status.roleReason !== null || status.running || status.lastCommitted || status.lastRejected;
    const incompatible = status.roleReason === 'incompatible';
    let state;
    let text;
    if (!status.running) {
      state = 'not-running';
      text = heardHost ? 'Live Share is open but not running. Start a session on the Live Share page.' : 'Live Share is not running.';
    } else if (incompatible) {
      state = 'incompatible';
      text = 'The Live Share page is a different version of the Toolbox. Reload both pages.';
    } else if (status.active) {
      state = 'active';
      const n = status.players;
      text = `Live Share is on · ${n} player${n === 1 ? '' : 's'} joined. This tab shares your saved map.`;
    } else {
      state = 'inactive';
      text = "Another Battle Map tab is sharing. Saving here doesn't update players.";
    }
    renderCompact(state, status.players);
    // The status above the embedded page appears once a Live Share page answered (or, for development,
    // with ?liveshare=1): without one, the Battle Map shows no Live Share status.
    if (!ui) {
      if (!heardHost && params.get('liveshare') !== '1') return;
      ui = buildStatus();
      ui.claim.addEventListener('click', () => publisher.claim());
    }
    markSaveButton(state === 'active');
    ui.status.dataset.state = state;
    if (ui.status.textContent !== text) ui.status.textContent = text;
    let pub = ['', ''];
    if (state === 'active') {
      const problem = seam.savedMapProblem();
      const rejected = status.lastRejected && status.lastOffered && status.lastRejected.publicationSeq === status.lastOffered.publicationSeq;
      const pending = status.lastOffered && !rejected && (!status.lastCommitted || status.lastCommitted.publicationSeq < status.lastOffered.publicationSeq);
      if (problem === 'unreadable') pub = ['problem', 'The saved map could not be loaded (its image is unreadable). Load the map image again and save.'];
      else if (problem === 'loading') pub = ['loading', 'Your saved map is still loading…'];
      else if (!seam.hasPublishedState()) pub = ['nothing', 'Players see nothing yet: save the map (Save button or Ctrl+S).'];
      else if (!seam.isLiveShareReady()) pub = ['preparing', 'Preparing your saved map for players…'];
      else if (rejected) pub = ['rejected', `Players were not updated: ${REJECTION_TEXT[status.lastRejected.reason] || 'the save was refused.'}`];
      else if (pending) pub = ['sending', 'Sending your saved map to players…'];
      else if (status.lastCommitted) pub = ['updated', 'Players have your last saved map.'];
      else pub = ['preparing', 'Preparing your saved map for players…'];
    }
    ui.publication.dataset.state = pub[0];
    if (ui.publication.textContent !== pub[1]) ui.publication.textContent = pub[1];
    // Unsaved edits stay on this screen: players keep the last save until the DM saves again.
    ui.unsaved.hidden = !(state === 'active' && unsaved() && seam.hasPublishedState());
    ui.claim.hidden = !(status.running && !status.active && !incompatible);
  }

  // The button's short form, for the closed panel: "Not running", "2 players · Sharing"...
  function renderCompact(state, players) {
    if (!toggle) return;
    let short;
    let look;
    if (state === 'active') {
      short = `${players} player${players === 1 ? '' : 's'} · Sharing`;
      look = 'sharing';
    } else if (state === 'inactive') {
      short = 'Another tab shares';
      look = 'attention';
    } else if (state === 'incompatible') {
      short = 'Reload needed';
      look = 'attention';
    } else {
      short = 'Not running';
      look = 'off';
    }
    const compact = document.getElementById('liveShareBtnState');
    if (compact && compact.textContent !== short) compact.textContent = short;
    toggle.dataset.state = look;
    const label = `Live Share: ${short.toLowerCase()}`;
    if (toggle.getAttribute('aria-label') !== label) toggle.setAttribute('aria-label', label);
  }

  // Unsaved edits (the Battle Map's own Save button state): players still have the last save.
  function unsaved() {
    const btn = document.getElementById('saveMapBtn');
    return !!btn && btn.dataset.state === 'dirty';
  }

  // The save button says what saving does while this tab is sharing.
  function markSaveButton(active) {
    const btn = document.getElementById('saveMapBtn');
    if (!btn) return;
    btn.dataset.liveShare = active ? 'active' : '';
    const saveLabel = active ? 'Save changes and update players' : 'Save map';
    btn.title = `${btn.dataset.state === 'dirty' ? 'Unsaved changes. ' : ''}${saveLabel} (Ctrl+S)`;
    btn.setAttribute('aria-label', btn.title);
  }
}

// Accepted player pings on the DM's map (2.4.1): an SVG over the map canvases (above the fog and the
// tokens, pointer-events none), whose drawing follows the Battle Map's view, so a ping stays on its
// world point through pan, zoom and resizes. Made on the first ping; nothing is kept.
function createDmPings(seam) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let svg = null;
  let view = null;
  let layer = null;
  let localId = 0; // the host's ids restart when it reloads: number pings here, so none is mistaken for another
  function place() {
    if (!svg) return;
    const v = seam.getView();
    svg.setAttribute('viewBox', `0 0 ${v.width} ${v.height}`);
    view.setAttribute('transform', `matrix(${v.scale} 0 0 ${v.scale} ${v.x} ${v.y})`);
  }
  function ensure() {
    if (svg) return true;
    const wrap = document.querySelector('.canvas-wrap');
    const above = document.getElementById('uiLayer');
    if (!wrap || !above || typeof seam.getView !== 'function') return false;
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ls-ping-overlay');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.dataset.testid = 'dm-ping-overlay';
    view = document.createElementNS(SVG_NS, 'g');
    svg.append(view);
    above.after(svg);
    layer = createPingLayer({ doc: document });
    layer.attach(view);
    seam.onViewChange(place);
    place();
    return true;
  }
  return {
    show(ping) {
      if (!ensure()) return;
      place();
      layer.show({ id: ++localId, x: ping.x, y: ping.y, seat: ping.seat }, seam.getView().cell);
    },
    clear() {
      if (layer) layer.clear();
    },
  };
}

// The status above the embedded Live Share page: what players get from this tab.
function buildStatus() {
  const slot = document.getElementById('liveShareStatusSlot') || document.body;
  const box = document.createElement('div');
  box.id = 'bm-live-share';
  box.setAttribute('aria-label', 'Live Share on this Battle Map');
  const status = document.createElement('div');
  status.dataset.testid = 'bm-live-share-status';
  status.setAttribute('role', 'status');
  const publication = document.createElement('div');
  publication.dataset.testid = 'bm-live-share-publication';
  publication.style.cssText = 'color:#9fb3c8;margin-top:4px';
  const unsavedNote = document.createElement('div');
  unsavedNote.dataset.testid = 'bm-live-share-unsaved';
  unsavedNote.style.cssText = 'color:#9fb3c8;margin-top:2px';
  unsavedNote.textContent = 'You have unsaved edits: they stay private until you save.';
  unsavedNote.hidden = true;
  const claim = document.createElement('button');
  claim.type = 'button';
  claim.className = 'btn btn-sm btn-outline-light mt-2';
  claim.textContent = 'Publish from this tab';
  claim.dataset.testid = 'bm-claim-publisher';
  claim.hidden = true;
  const note = document.createElement('div');
  note.style.cssText = 'color:#fbbf24;font-size:12px;margin-top:6px';
  note.textContent = 'Players see your last saved map, with your fog. Hidden tokens, the uncovered map, HP and DM-only data are never sent.';
  box.append(status, publication, unsavedNote, claim, note);
  slot.append(box);
  return { status, publication, unsaved: unsavedNote, claim };
}
