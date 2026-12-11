/**
 * Live Share player page (liveshare-dev.html), and the Milestone 0 networking test host.
 *
 * With `#room=...` (a join link from the Live Share page) the page is the player: since 5B.3 the
 * product join flow (see "Player" below). Without it, the page is the Milestone 0 networking test
 * host, a development tool: it creates a room on the relay, and for every player that joins it opens
 * a WebRTC data channel and sends "hello".
 *
 * Milestone 2: the Live Share session page (live-share.html; until 5A.4 the Battle Map itself) shares
 * the Battle Map, and its join links open this page as a player. The player then draws each Battle Map snapshot it
 * receives, read-only, keeping only the newest revision (battlemap-snapshot.js, battlemap-view.js).
 * Milestone 3: it then asks for the assets that snapshot references and it doesn't have yet (the
 * player-visible background, custom token art), fills them in as they arrive, and releases them all
 * when the session ends (asset-cache.js). The structured map never waits for them.
 * Milestone 5B.2: the player speaks protocol v1 (protocol-v1.js). Once connected it is shown the
 * host's admission state (seats, lock, whether a password is needed), joins a seat, and only then is
 * sent the map (surface-snapshot) and may ask for assets.
 * Milestone 7A.2: the seat id and credential the host returns are kept in this tab's sessionStorage,
 * so a reload or a lost connection takes the seat back by itself (see "Player" below).
 * Milestone 5B.3: the product join screen (seat, password when required, Join Room), its progress
 * and its reason-specific messages; diagnostics move into a collapsed troubleshooting section.
 * Milestone 6: map pings. A click or tap on the shown map (a press that didn't pan, player-view.js)
 * asks the host to ping that point, in Battle Map world coordinates; nothing is drawn until the host
 * accepts it and sends it to every admitted player, this one included (ping-layer.js).
 * Legacy, development only: the Milestone 0 host below still sends a v0 "hello" (the networking
 * harness); the player accepts that one message and nothing else of v0. It goes when that harness moves
 * to the session host.
 *
 * Development query parameters (kept in join links, so host and player agree):
 *   ?relay=ws://host:port   use this relay instead of the default
 *   ?forceRelay=1           ICE may only use TURN relay candidates (debug/test only: normal use
 *                           keeps "all", so direct paths win); with no TURN available the browser
 *                           gathers nothing, which exercises the "WebRTC blocked" diagnostics
 *
 * TURN: before each connection the page fetches short-lived TURN credentials from the relay
 * (ice-config.js). If that fails the connection goes ahead STUN-only, with a notice.
 *   ?iceTimeoutMs=20000     how long a peer may take to connect before it is reported as failed
 */
import { resolveRelayUrl } from './modules/live-share/config.js';
import { buildJoinUrl, readRoomIdFromHash } from './modules/live-share/room-id.js';
import { SignalingClient } from './modules/live-share/signaling-client.js';
import { PeerLink } from './modules/live-share/peer-link.js';
import { HostSession } from './modules/live-share/host-session.js';
import { resolveIceServers, hasTurnServer } from './modules/live-share/ice-config.js';
import { encodeHello, parseChannelMessage } from './modules/live-share/protocol.js';
import { PROTOCOL_V1, parseHostMessage, encode } from './modules/live-share/protocol-v1.js';
import { encodeAssetRequest } from './modules/live-share/asset-protocol.js';
import { createAssetCache } from './modules/live-share/asset-cache.js';
import { createSnapshotReceiver } from './modules/live-share/battlemap-snapshot.js';
import { renderBattleMapSnapshot, setPlayerView, computeViewBox } from './modules/live-share/battlemap-view.js';
import { createPlayerView } from './modules/live-share/player-view.js';
import { createPingLayer } from './modules/live-share/ping-layer.js';
import { createSeatRecoveryStore } from './modules/live-share/seat-recovery-store.js';
import { createPlayerRecovery } from './modules/live-share/player-recovery.js';
// Built-in token images by preset id (2.3.30); published as globalThis.BattleMapTokenPresets.
import './modules/battle-map-token-presets.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const relayUrl = resolveRelayUrl(location);
const linkOptions = {
  iceTransportPolicy: params.get('forceRelay') === '1' ? 'relay' : 'all',
  connectTimeoutMs: clampInt(params.get('iceTimeoutMs'), 2000, 120000, 20000),
};

let signaling = null;
// Diagnostics hold states and prototype messages only: never the room id or join link, and
// peer-link.js reports candidate types rather than IP addresses.
const diag = {
  role: null,
  relay: relayUrl ? new URL(relayUrl.replace(/^ws/, 'http')).host : null,
  signaling: 'idle',
  signalingError: null,
  lastProtocolError: null,
  lastSent: null,
  lastReceived: null,
  // TURN availability only ({configured, status, message}); credentials are never kept here.
  turn: null,
  peers: {},
};

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// Show whether the TURN fallback is available for the connection being prepared.
function showTurn(turn) {
  diag.turn = turn;
  const note = $('ls-turn-note');
  note.textContent = turn.message;
  note.classList.toggle('d-none', turn.status === 'available');
  renderDiagnostics();
}

// Fetch this connection's ICE servers (the host's HostSession does the same for each player).
async function prepareIceServers() {
  const { iceServers, turn } = await resolveIceServers({ relayUrl });
  showTurn(turn);
  return iceServers;
}

// Live values copied into the diagnostics at each render (counts and states only).
const diagnosticsSources = {};

function renderDiagnostics() {
  // Includes non-fatal relay problems (ignored frames, messages for a peer that already left).
  if (signaling && signaling.lastError) diag.signalingError = signaling.lastError;
  for (const [key, read] of Object.entries(diagnosticsSources)) diag[key] = read();
  $('ls-diag').textContent = JSON.stringify(diag, null, 2);
}

function trackSignaling(client) {
  diag.signaling = client.state;
  client.on('state', ({ state }) => {
    diag.signaling = state;
    renderDiagnostics();
  });
  client.on('closed', ({ error }) => {
    diag.signalingError = error;
    renderDiagnostics();
  });
}

function describeFailure(failure) {
  const label =
    failure.kind === 'signaling'
      ? 'Signaling failure'
      : failure.kind === 'ice'
        ? 'Connection failure (ICE)'
        : failure.kind === 'no-candidates'
          ? 'WebRTC blocked in this browser'
          : `Connection failure (${failure.kind})`;
  return `${label}: ${failure.message}`;
}

// ---- Host -------------------------------------------------------------------------------------

function initHost() {
  diag.role = 'host';
  // The networking test host is a development tool, not the way to share with players.
  $('ls-dev-note').classList.remove('d-none');
  $('ls-title').lastChild.textContent = ' Live Share — networking test';
  document.title = "The DM's Toolbox: Live Share networking test";
  diag.roomRegistered = false;
  diag.playersOnRelay = 0;
  $('ls-host').classList.remove('d-none');
  const rows = new Map(); // peerId -> { status }
  let session = null;
  let joinUrl = null;

  const setStatus = (text) => {
    $('ls-host-status').textContent = text;
  };

  const renderPeers = () => {
    const list = $('ls-peers');
    list.replaceChildren();
    if (rows.size === 0) {
      const empty = document.createElement('li');
      empty.className = 'list-group-item text-body-secondary';
      empty.textContent = 'No players connected.';
      list.append(empty);
      return;
    }
    let n = 0;
    for (const [peerId, entry] of rows) {
      const item = document.createElement('li');
      item.className = 'list-group-item d-flex justify-content-between';
      item.dataset.peerId = peerId;
      item.dataset.testid = 'peer';
      const name = document.createElement('span');
      name.textContent = `Player ${++n}`;
      const status = document.createElement('span');
      status.textContent = entry.status;
      item.append(name, status);
      list.append(item);
    }
  };

  const onPeerLink = ({ peerId, link }) => {
    const entry = rows.get(peerId);
    const update = (status) => {
      entry.status = status;
      renderPeers();
    };
    update('Connecting…');
    link.on('diagnostics', ({ snapshot }) => {
      if (!rows.has(peerId)) return;
      diag.peers[peerId] = snapshot;
      renderDiagnostics();
    });
    link.on('open', () => {
      if (link.send(encodeHello('hello'))) diag.lastSent = 'hello';
      update('Connected — sent "hello"');
      renderDiagnostics();
    });
    link.on('failed', (failure) => {
      update(describeFailure(failure));
      // The player's row goes when it leaves; keep the last failure so the diagnosis survives.
      diag.lastPeerFailure = failure;
      // Gathering no candidates is about this browser, not the player: say so on the host itself.
      if (failure.kind === 'no-candidates') setStatus(describeFailure(failure));
      renderDiagnostics();
    });
    link.on('close', () => {
      if (!link.failure) update('Disconnected');
    });
  };

  const endSession = () => {
    if (!session || !session.active) return;
    session.end();
    setStatus('Session ended');
    $('ls-end').disabled = $('ls-copy').disabled = $('ls-reveal').disabled = true;
    $('ls-link').classList.add('d-none');
    $('ls-start').disabled = false;
  };

  $('ls-start').addEventListener('click', () => {
    $('ls-start').disabled = true;
    diag.signalingError = null;
    diag.peers = {};
    diag.roomRegistered = false;

    session = new HostSession({ relayUrl, linkOptions });
    session.on('ready', () => {
      diag.roomRegistered = true;
      setStatus('Room open — waiting for players');
      $('ls-end').disabled = $('ls-copy').disabled = $('ls-reveal').disabled = false;
    });
    session.on('peer-joined', ({ peerId }) => {
      rows.set(peerId, { status: 'Preparing connection…' });
      diag.playersOnRelay = rows.size;
      renderPeers();
    });
    session.on('turn', ({ turn }) => showTurn(turn));
    session.on('peer-link', onPeerLink);
    session.on('peer-left', ({ peerId }) => {
      rows.delete(peerId);
      delete diag.peers[peerId];
      diag.playersOnRelay = rows.size;
      renderPeers();
      renderDiagnostics();
    });
    session.on('closed', ({ error }) => {
      if (error) {
        setStatus(`Signaling failure: ${error.message}`);
        $('ls-end').disabled = $('ls-copy').disabled = $('ls-reveal').disabled = true;
        $('ls-start').disabled = false;
      }
    });
    const roomId = session.start();
    signaling = session.signaling;
    trackSignaling(signaling);
    joinUrl = buildJoinUrl(location.href, roomId);
    $('ls-link').textContent = joinUrl;
    setStatus('Connecting to relay…');
    renderDiagnostics();
  });

  $('ls-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      $('ls-copy').textContent = 'Copied';
      setTimeout(() => ($('ls-copy').textContent = 'Copy join link'), 1500);
    } catch {
      $('ls-link').classList.remove('d-none');
    }
  });
  $('ls-reveal').addEventListener('click', () => $('ls-link').classList.toggle('d-none'));
  $('ls-end').addEventListener('click', endSession);
  window.addEventListener('pagehide', endSession);
}

// ---- Player -----------------------------------------------------------------------------------
//
// Milestone 5B.3: the product join flow. The page has a presentation state (data-state on #ls-player)
// that only decides what is shown; whether this player is admitted is the host's decision alone, and
// nothing about the map is drawn or requested before the host's accepted join-result.
//
//   connecting          preparing the connection, reaching the relay and the host
//   waiting-for-room    connected; waiting for the host's room state
//   ready-to-join       the join form (seat, password if required, Join Room)
//   joining             one join request sent; the form is held until the host answers
//   join-rejected       the host refused; still on the join form, with the reason
//   joined-loading      admitted; waiting for the shared map
//   connected           admitted and showing the map (or told that none is shared yet)
//   reconnecting        (7A.2) taking this player's seat back by itself: after a reload, or after the
//                       connection was lost; the last map stays on screen, marked not live
//   reconnect-failed    (7A.2) the retries ran out; Try again starts over (the seat record is kept)
//   seat-not-restored   (7A.2) the host can't give the seat back; the join form, to join normally
//   host-reconnecting   (7C.2) the DM's page went away and may come back; the relay connection waits
//   session-ended       the host ended it, removed this player, or the player left
//   session-expired     (7C.2) the DM's page didn't come back within the relay's grace
//   host-disconnected   the connection to the host was lost (and there is no seat to reconnect to)
//   unable-to-connect   the session could not be reached
//
// Milestone 7A.2, reconnect (player-recovery.js, seat-recovery-store.js, reconnect-scheduler.js):
//   - The page keeps the seat id and credential the host returned in this tab's sessionStorage (never
//     anything typed). A reload, or a lost connection, reconnects with a fresh relay connection, peer
//     connection and data channel and, once the host's admission-state arrives, sends one
//     rejoin-request. The host (7A.1) gives the seat back even if it still sees the old connection, and
//     rotates the credential, which replaces the stored one.
//   - Leave clears the record before telling the host. Every session-ended reason clears it. A record
//     the host no longer honors is answered invalid-credential, which clears it: "Your previous seat
//     can no longer be restored." and the normal join form.
//   - 7C.2, the DM's page reloads: the relay keeps the room for its grace and says the host is away
//     (host-away, or welcome.hostAway). The page shows "The DM's Live Share page is reconnecting…",
//     stops any retry and KEEPS its relay connection (the old peer link is dropped). The resumed host's
//     first offer on that connection is taken by a fresh peer link (with a seat record, as a recovery
//     attempt that then rejoins; without one, as a normal connection). If the host doesn't come back,
//     the relay closes it with 4408 host-expired: definitive, the record goes ("didn't come back").
//   - 7A.3: each admission (a normal join or a reclaim) starts a new receive epoch: the snapshot
//     revision floor and the asset cache's transfer state are reset (joinAccepted); verified assets,
//     the map on screen and the player's view stay.
//
// Each connection is one TRANSPORT (relay socket + peer link) with a generation number. Opening a new
// one retires the old one first, and every callback checks its generation, so nothing from an old or
// abandoned connection can change the page, send a request or save a credential.
//
// Two stale-work guards, with different jobs:
//   - the page's transport generation (`gen`, checked by live()) owns the page's own transport state:
//     whether a continuation or callback may create a relay socket or peer link, install it as the
//     current `signaling` / `link`, or touch the screen. It also covers what runs before the controller
//     can know about it: openTransport() awaits the TURN credentials first, and an attempt retired during
//     that await (its 25 s deadline) resumes later on its own (tested: "TURN request is in flight");
//   - the controller's attempt token (player-recovery.js) owns the recovery decisions: whether a
//     rejoin-request is sent, a join-result is acted on (credential saved, seat restored, record cleared)
//     and a failure is counted or retried.

const STATES = Object.freeze([
  'connecting',
  'waiting-for-room',
  'ready-to-join',
  'joining',
  'join-rejected',
  'joined-loading',
  'connected',
  'reconnecting',
  'reconnect-failed',
  'seat-not-restored',
  'host-reconnecting',
  'session-ended',
  'session-expired',
  'host-disconnected',
  'unable-to-connect',
]);
const JOIN_FORM_STATES = new Set(['ready-to-join', 'joining', 'join-rejected', 'seat-not-restored']);

// What a refused join means to the player (protocol-v1 JOIN_REJECT_REASONS; fixed codes only).
const JOIN_REFUSED = {
  'bad-password': 'That password is incorrect.',
  'room-locked': "The room is locked. The DM isn't letting new players join right now.",
  'seat-unavailable': 'That seat is no longer available. Choose another seat. If it was your seat, ask the DM to reset it.',
  'seat-disabled': 'That seat is disabled. Choose another seat.',
  'unknown-seat': 'That seat no longer exists. Choose another seat.',
  throttled: 'Too many attempts. Try again shortly.',
  'session-ended': 'This session has ended.',
  'already-admitted': "You have already joined this session. Reload the page if it doesn't show the map.",
  'invalid-credential': "Your seat couldn't be restored. Choose a seat to join.",
  'malformed-request': 'The join request could not be accepted. Try again.',
};
// Why the session ended for this player (protocol-v1 SESSION_END_REASONS).
const SESSION_ENDED = {
  ended: 'The host ended the session.',
  kicked: 'You were removed from the session.',
  'seat-reset': 'Your seat was reset by the host.',
  'seat-disabled': 'Your seat was disabled by the host.',
  left: 'You left the session.',
};
const VERSION_MISMATCH = "The host is using a different version of The DM's Toolbox. Reload this page and try again.";
const CONNECTION_LOST = 'Connection to the host was lost.';
// Milestone 7A.2 (fixed text: never a credential, peer id or relay detail).
const RECONNECTING = 'Connection lost. Reconnecting…';
const RECONNECTING_RELOAD = 'Reconnecting to your seat…';
const RECONNECT_FAILED = "Couldn't reconnect. Check your connection and try again.";
const SEAT_NOT_RESTORED = 'Your previous seat can no longer be restored.';
const SESSION_GONE = 'This Live Share session is no longer running.';
// Milestone 7C.2.
const HOST_RECONNECTING = "The DM's Live Share page is reconnecting…";
const HOST_EXPIRED = "The DM's Live Share page didn't come back, so the session ended.";
// Signals from a returning host held until its new peer link exists (an offer and its candidates).
const MAX_HELD_SIGNALS = 64;
// Connection problems the player can act on, by signaling error code; anything else is generic.
const SIGNALING_FAILED = {
  'no-host': "This Live Share session isn't running. The link may be old, or your DM hasn't started it yet.",
  'room-full': 'This Live Share room is full.',
  'host-left': 'The host ended the session.',
};
const UNABLE_TO_CONNECT = 'Unable to connect to this Live Share session.';
function describePlayerFailure(failure) {
  if (failure.kind === 'no-candidates') return 'This browser is blocking the connection Live Share needs (WebRTC). A VPN or privacy extension can cause this.';
  if (failure.kind === 'ice') return "Couldn't reach the host's browser. Your network may be blocking the connection.";
  return UNABLE_TO_CONNECT;
}

const sameMap = (a, b) =>
  a.map.width === b.map.width && a.map.height === b.map.height && a.mapTransform.scale === b.mapTransform.scale && a.mapTransform.x === b.mapTransform.x && a.mapTransform.y === b.mapTransform.y;

function initPlayer(roomId) {
  diag.role = 'player';
  diag.roomFound = null;
  $('ls-player').classList.remove('d-none');
  let link = null; // the current transport's peer link
  let gen = 0; // the current transport's generation; every transport callback checks it
  let admitted = false; // the current transport has been admitted by the host
  let ended = false; // terminal: this page connects to nothing again
  let seat = null; // { id, name } of the seat this player holds (kept while reconnecting to it)
  let room = null; // the host's last admission state
  let mapShared = null; // from session-state: whether the DM shares a Battle Map (null: not told yet)
  diag.admission = 'not joined';

  // ---- Presentation state ----
  let state = 'connecting';
  const setState = (next) => {
    if (!STATES.includes(next)) return;
    state = next;
    $('ls-player').dataset.state = next;
    diag.playerState = next;
    $('ls-join').classList.toggle('d-none', !JOIN_FORM_STATES.has(next));
    $('ls-session').classList.toggle('d-none', !seat);
    $('ls-retry').classList.toggle('d-none', next !== 'reconnect-failed');
    renderDiagnostics();
  };
  const setStatus = (text) => {
    $('ls-player-status').textContent = text;
  };
  // Technical detail of the last connection problem, for troubleshooting only (never the main text).
  const setDetail = (text) => {
    $('ls-player-status-detail').textContent = text;
  };
  const sendV1 = (type, fields) => {
    const encoded = encode(type, fields);
    return !!(encoded.ok && link && link.send(encoded.text));
  };

  // ---- Seat recovery (7A.2) ----
  const store = createSeatRecoveryStore();
  const recovery = createPlayerRecovery({
    roomId,
    store,
    // While the host is away the kept relay connection is adopted, not replaced (7C.2).
    openAttempt: (token) => (adoptable && adoptable.gen === gen ? adoptable.attach(token) : openTransport(token)),
    closeAttempt: () => closeTransport(),
    sendRejoin: (token, fields) => recovery.isCurrent(token) && sendV1('rejoin-request', fields),
    onEvent: (event, detail) => onRecoveryEvent(event, detail),
    hidden: document.visibilityState === 'hidden',
  });
  const recovering = () => recovery.mode === 'recovering';
  document.addEventListener('visibilitychange', () => recovery.setHidden(document.visibilityState === 'hidden'));
  window.addEventListener('online', () => recovery.online());
  $('ls-retry').addEventListener('click', () => recovery.retry());

  // ---- Join form ----
  // Updated in place from each admission state, never rebuilt, so the focused control, the selected
  // seat and a typed password survive updates about other seats.
  const select = $('ls-join-seat');
  const password = $('ls-join-password');
  const submit = $('ls-join-submit');
  const setError = (text) => {
    $('ls-join-error').textContent = text;
  };
  const chosen = () => (room ? room.seats.find((s) => s.id === select.value) || null : null);
  const canSubmit = () => {
    const s = chosen();
    return !!(room && JOIN_FORM_STATES.has(state) && !room.locked && s && s.available && (!room.passwordRequired || password.value.length > 0) && state !== 'joining');
  };
  const refreshSubmit = () => {
    submit.disabled = !canSubmit();
  };
  let lastSeatsKey = null;
  const renderSeats = (seats) => {
    const key = JSON.stringify(seats);
    if (key === lastSeatsKey) return;
    lastSeatsKey = key;
    const keep = select.value;
    const options = [...select.options].slice(1); // the "Choose a seat…" placeholder stays
    // Reuse an option per seat id; drop the seats that went away; keep the host's order.
    const byId = new Map(options.map((o) => [o.value, o]));
    for (const o of options) if (!seats.some((s) => s.id === o.value)) o.remove();
    let before = select.options[0];
    for (const s of seats) {
      const option = byId.get(s.id) || document.createElement('option');
      option.value = s.id;
      option.textContent = s.available ? s.name : `${s.name} — taken`;
      option.disabled = !s.available;
      if (before.nextSibling !== option) before.after(option);
      before = option;
    }
    select.value = keep;
    if (select.value !== keep) select.value = '';
    $('ls-join-seat-help').classList.toggle('d-none', !seats.some((s) => !s.available));
  };
  // A new room state from the host: what is shown, and what a stale choice now means.
  const renderRoom = (next) => {
    const previous = room;
    room = next;
    const wasChosen = previous && previous.seats.find((s) => s.id === select.value);
    renderSeats(next.seats);
    if (wasChosen && wasChosen.available) {
      const now = next.seats.find((s) => s.id === wasChosen.id);
      if (!now || !now.available) {
        select.value = '';
        setError(!now ? 'The seat you chose was removed. Choose another seat.' : 'The seat you chose was just taken. Choose another seat.');
      }
    }
    const row = $('ls-join-password-row');
    if (!next.passwordRequired && !row.classList.contains('d-none')) password.value = ''; // no longer asked for
    row.classList.toggle('d-none', !next.passwordRequired);
    $('ls-join-note').textContent = next.locked
      ? "The room is locked. The DM isn't letting new players join right now."
      : next.seats.length === 0
        ? 'No seats are available yet. Waiting for the host…'
        : next.seats.some((s) => s.available)
          ? 'Choose your seat to join the session.'
          : 'Every seat is taken right now. Waiting for the host…';
    $('ls-join').dataset.locked = String(next.locked);
    if (state === 'waiting-for-room') setState('ready-to-join');
    refreshSubmit();
  };
  select.addEventListener('change', () => {
    if (state === 'join-rejected' || state === 'seat-not-restored') setError('');
    refreshSubmit();
  });
  password.addEventListener('input', refreshSubmit);
  $('ls-join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!canSubmit() || recovering()) return; // also stops a second Enter / click while joining
    const s = chosen();
    const fields = { seatId: s.id, ...(room.passwordRequired ? { password: password.value } : {}) };
    if (!sendV1('join-request', fields)) return;
    setError('');
    $('ls-join-fields').disabled = true;
    setState('joining');
    setStatus('Joining…');
    refreshSubmit();
  });
  const joinRefused = (reason) => {
    diag.admission = `refused: ${reason}`;
    $('ls-join-fields').disabled = false;
    setState('join-rejected');
    setStatus('Connected to host');
    setError(JOIN_REFUSED[reason] || JOIN_REFUSED['malformed-request']);
    if (reason === 'seat-unavailable' || reason === 'seat-disabled' || reason === 'unknown-seat') select.value = '';
    refreshSubmit();
    // Focus where the player fixes it.
    (reason === 'bad-password' && room && room.passwordRequired ? password : select).focus();
  };
  // Admitted, by a normal join or a reclaim: the seat is the host's answer, never the form's choice.
  const joinAccepted = (accepted) => {
    // 7A.3: a new admission starts a new receive epoch. Synchronously, before this message handler
    // returns, so the host's first snapshot and asset answers after its join-result (each a later
    // message) already find it: the host's current snapshot is applied whatever its revision, and
    // nothing about the old connection's asset transfers (waiting, partial, failed, retries) carries
    // over. Verified assets, the map on screen and the player's view stay. (The old connection's own
    // messages are already dropped by the transport generation check.)
    receiver.resetForAdmission();
    assets.resetTransport();
    seat = accepted;
    admitted = true;
    password.value = ''; // not needed any more, and not left in the page
    setError('');
    $('ls-join-fields').disabled = false;
    diag.admission = 'joined';
    $('ls-join-status').textContent = `Joined as ${seat.name}`;
    $('ls-leave').disabled = false;
    setStatus('Connected to host');
    setState('joined-loading');
    showMapWaiting();
    $('ls-join-status').focus();
  };

  // ---- Map ----
  // The Battle Map, once admitted: newest revision wins, older ones are ignored.
  let latest = null;
  let mapStale = false; // the map shown is from before a lost connection, not live
  const assets = createAssetCache({
    requestAssets: (ids) => link && admitted && link.send(encodeAssetRequest(PROTOCOL_V1, ids)),
    onReady: () => draw(),
  });
  const showMapWaiting = () => {
    const waiting = $('ls-map-waiting');
    const text = latest ? '' : mapShared === false ? "The DM isn't sharing a map yet. It will appear here when they do." : admitted ? 'Loading map…' : '';
    waiting.textContent = text;
    waiting.classList.toggle('d-none', !text || !admitted || ended);
    if (admitted && !ended && (latest || mapShared === false)) setState('connected');
  };
  // ---- Pings (Milestone 6) ----
  // Only the host's accepted pings are drawn: a tap sends a request and shows nothing by itself, so
  // what this player sees is what everyone sees, and a refused or rate-limited ping shows nothing.
  const pingCounts = { sent: 0, received: 0 };
  const pings = createPingLayer({
    doc: document,
    onChange: () => {
      diag.pings = pingDiag();
      renderDiagnostics();
    },
  });
  const pingDiag = () => ({ ...pingCounts, ...pings.stats() });
  diag.pings = pingDiag();
  const r2 = (n) => Math.round(n * 100) / 100;
  // A ping needs a joined player looking at a live map: not while joining, loading, reconnecting,
  // ended or cut off. A background image still loading doesn't matter: a ping is a point on the
  // structured map.
  const canPing = () => !!(state === 'connected' && admitted && !ended && latest && !mapStale && link && link.opened && !diag.versionMismatch);
  const requestPing = (world) => {
    if (!canPing()) return;
    // On the map only: the area the host accepts (the fitted rectangle, the map and its contents).
    const box = computeViewBox(latest);
    if (world.x < box.x || world.y < box.y || world.x > box.x + box.w || world.y > box.y + box.h) return;
    if (sendV1('map-ping', { surface: 'battle-map', x: r2(world.x), y: r2(world.y) })) pingCounts.sent += 1;
    diag.pings = pingDiag();
  };
  const showPing = (ping) => {
    if (!admitted || ended || !latest || ping.surface !== 'battle-map') return;
    pingCounts.received += 1;
    pings.show(ping, latest.grid.size);
    pings.attach($('ls-map'));
  };
  const clearPings = () => pings.clear();

  // The player's own pan / zoom (2.3.30). Local only: it changes which part of the map this screen
  // shows, never the snapshot, and nothing about it is ever sent to the host.
  let viewFrame = 0;
  const camera = createPlayerView({
    element: $('ls-map'),
    getFit: () => (latest ? computeViewBox(latest) : null),
    // Pointer moves can come faster than frames: redraw the view at most once per frame.
    onView: () => {
      if (viewFrame) return;
      viewFrame = requestAnimationFrame(() => {
        viewFrame = 0;
        if (latest) setPlayerView($('ls-map'), latest, camera.view());
        diag.view = camera.stats();
      });
    },
    // A click or tap that did not pan or pinch: a ping at that map point (Milestone 6).
    onTap: (world) => {
      requestPing(world);
      diag.view = camera.stats();
      renderDiagnostics();
    },
  });
  $('ls-map-fit').addEventListener('click', () => {
    camera.reset();
    renderDiagnostics();
  });
  diag.view = camera.stats();
  // Structured state first; the background and token art fill in whenever they are here.
  const presetUrl = (id) => globalThis.BattleMapTokenPresets.presetSrc(id);
  const draw = () => {
    if (!latest) return;
    const background = assets.backgroundFor(latest);
    renderBattleMapSnapshot($('ls-map'), latest, { background, tokenUrl: (id) => assets.url(id), presetUrl }, camera.view());
    pings.attach($('ls-map')); // the redraw replaced the map's contents; the pings go back on top
    diag.pings = pingDiag();
    diag.view = camera.stats();
    const status = latest.background ? assets.status(latest.background.assetId) : null;
    $('ls-map-assets').textContent = !latest.background
      ? 'No map image shared.'
      : background && background.current
        ? 'Map image shown.'
        : status === 'failed'
          ? 'The map image could not be loaded.' // never an older image in its place
          : background
            ? 'Updating the map image…'
            : 'Loading the map image…';
    diag.assets = assets.stats();
    renderDiagnostics();
  };
  const setMapStatus = (text) => {
    $('ls-map-status').textContent = text;
  };
  const markMapLive = (revision) => {
    mapStale = false;
    $('ls-map-section').classList.remove('ls-map-disconnected');
    setMapStatus(`Live — revision ${revision}`);
  };
  const receiver = createSnapshotReceiver({
    onApply: (snapshot) => {
      // A different map (another image size or map transform) starts fitted; any other update
      // (tokens, overlays, grid, fog) keeps the player's pan and zoom.
      if (latest && camera.view() && !sameMap(latest, snapshot)) camera.reset();
      latest = snapshot;
      assets.sync(snapshot);
      draw();
      $('ls-map-section').classList.remove('d-none');
      markMapLive(snapshot.revision);
      showMapWaiting();
    },
  });
  diag.snapshots = receiver.stats();
  diag.assets = assets.stats();
  // A lost connection keeps the last map on screen, marked as no longer live.
  const markMapDisconnected = () => {
    if (receiver.lastAppliedRevision > 0) {
      mapStale = true;
      setMapStatus(`Disconnected — showing the last map received (revision ${receiver.lastAppliedRevision})`);
      $('ls-map-section').classList.add('ls-map-disconnected');
    }
  };

  // ---- Ending ----
  // The page stops connecting. Whether the seat record goes is the caller's decision (endSession):
  // a page being unloaded (pagehide) keeps it, so a reload can reconnect.
  const leave = (status, next = 'session-ended') => {
    if (ended) return;
    ended = true;
    password.value = '';
    clearPings();
    markMapDisconnected();
    // The session is over: every received image is released; the structured map stays.
    assets.dispose();
    draw();
    closeTransport();
    $('ls-leave').disabled = true;
    $('ls-map-waiting').classList.add('d-none');
    if (status) setStatus(status);
    setState(next);
  };
  // A definitive end for this player (removed, the session ended, left): the seat record goes first.
  const endSession = (status, next = 'session-ended') => {
    recovery.terminal();
    leave(status, next);
  };

  // Leave Session: the record goes FIRST (so nothing in this page or after a reload reconnects), then
  // the host is told, so the seat is released (not kept for a reconnect); the host answers
  // session-ended 'left', or the page leaves anyway after a second. Closing or reloading the page is
  // not a leave: no leave is sent, and the seat stays reserved on the host for the reload to reclaim.
  $('ls-leave').addEventListener('click', () => {
    recovery.terminal();
    if (admitted && sendV1('leave', {})) {
      $('ls-leave').disabled = true;
      setStatus('Leaving…');
      setTimeout(() => leave('You left the session.'), 1000);
    } else leave('You left the session.');
  });
  window.addEventListener('pagehide', () => leave());

  // ---- Recovery events ----
  function onRecoveryEvent(event, detail = {}) {
    if (ended) return;
    if (event === 'reconnecting') {
      setError('');
      $('ls-map-waiting').classList.add('d-none');
      setStatus(detail.reload ? RECONNECTING_RELOAD : RECONNECTING);
      setState('reconnecting');
    } else if (event === 'recovered') {
      diag.recoverySaved = detail.saved; // false: still joined, but a later reload can't reconnect
      joinAccepted(detail.seat);
    } else if (event === 'failed') {
      closeTransport();
      setStatus(RECONNECT_FAILED);
      setState('reconnect-failed');
    } else if (event === 'seat-not-restored') {
      // The host keeps nothing for this player: the normal join form on this same connection.
      seat = null;
      admitted = false;
      diag.admission = 'not joined';
      password.value = '';
      $('ls-join-fields').disabled = false;
      setStatus(SEAT_NOT_RESTORED);
      setState('seat-not-restored');
      setError(SEAT_NOT_RESTORED);
      if (room) renderRoom(room);
      refreshSubmit();
    } else if (event === 'ended') {
      leave(detail.reason === 'host-left' ? SIGNALING_FAILED['host-left'] : SESSION_ENDED.ended);
    } else if (event === 'gone') {
      leave(SESSION_GONE);
    } else if (event === 'host-away') {
      setError('');
      $('ls-join-fields').disabled = false;
      $('ls-map-waiting').classList.add('d-none');
      setStatus(HOST_RECONNECTING);
      setState('host-reconnecting');
    } else if (event === 'expired') {
      leave(HOST_EXPIRED, 'session-expired');
    } else if (event === 'version-mismatch') {
      diag.versionMismatch = true;
      setDetail('The host sent a message in another Live Share protocol version.');
      leave(VERSION_MISMATCH, 'unable-to-connect');
    }
  }

  // The admitted connection was lost (not a removal or a leave): reconnect to the seat if there is a
  // record; otherwise say the connection was lost, as before 7A.2.
  function connectionLost() {
    if (ended) return;
    admitted = false;
    clearPings(); // pings are only for the moment: none survive a lost connection, none are replayed
    markMapDisconnected();
    if (recovery.connectionLost()) return;
    setStatus(CONNECTION_LOST);
    const lostGen = gen;
    // When the host ends the session the data channel can close a moment before the relay's
    // "host left" arrives; keep listening briefly so the player is told the real reason.
    setTimeout(() => {
      if (lostGen === gen) leave(null, 'host-disconnected');
    }, 2000);
  }

  // ---- Connection ----
  // One transport at a time: a new one retires the old (its callbacks are dead from that moment).
  // 7C.2: while the host is away, the kept relay connection ({ gen, attach(token) }) and the host's
  // signals that arrived before a peer link was there to take them.
  let adoptable = null;
  let held = [];
  diag.transportsOpened = 0;
  function closeTransport() {
    gen += 1;
    adoptable = null;
    held = [];
    admitted = false;
    const l = link;
    const s = signaling;
    link = null;
    signaling = null;
    if (l) l.close();
    if (s) s.close();
  }

  // A fresh transport: relay socket, then (on "welcome") a peer link answering the host's offer.
  // `token` is the recovery attempt it belongs to (0: a normal connection, no recovery).
  async function openTransport(token = 0) {
    closeTransport();
    const myGen = gen;
    const live = () => myGen === gen && !ended;
    // TURN credentials first: once the relay says "welcome" the host's offer follows at once, so the
    // peer connection must be ready to take it.
    let iceServers = await prepareIceServers();
    if (!live()) return;

    const sig = new SignalingClient({ relayUrl, roomId, role: 'peer' });
    signaling = sig;
    trackSignaling(sig);
    diag.transportsOpened += 1;
    // The recovery attempt this connection's peer link belongs to now (0: none). A kept connection
    // (the host was away) gets a new one when its new peer link is attached.
    let linkToken = token;
    const isAttempt = () => linkToken !== 0 && recovery.isCurrent(linkToken);

    // A peer link on this relay connection, for recovery attempt `t` (0: a normal connection).
    const attachLink = (t) => {
      linkToken = t;
      const attempt = t !== 0;
      const l = new PeerLink({ role: 'player', sendSignal: (data) => sig.sendSignal(data), iceServers, ...linkOptions });
      link = l;
      const mine = () => live() && link === l;
      l.on('diagnostics', ({ snapshot }) => {
        if (!mine()) return;
        diag.peers.host = snapshot;
        renderDiagnostics();
      });
      l.on('open', () => {
        if (!mine()) return;
        if (attempt) return; // a reconnect stays "reconnecting" until the host has given the seat back
        setStatus('Connected to host');
        setState('waiting-for-room');
        $('ls-join-note').textContent = 'Waiting for the room…';
      });
      l.on('message', ({ data }) => {
        if (!mine()) return;
        onMessage(t, data);
      });
      l.on('failed', (failure) => {
        if (!mine()) return;
        setDetail(describeFailure(failure));
        if (attempt && recovery.isCurrent(t)) return recovery.attemptFailed(t);
        if (admitted) return connectionLost();
        if (recovering()) return; // a connection replaced by a running recovery
        leave(describePlayerFailure(failure), 'unable-to-connect');
      });
      l.on('close', () => {
        if (!mine()) return;
        if (attempt && recovery.isCurrent(t)) return recovery.attemptFailed(t);
        if (admitted) return connectionLost();
        if (recovering()) return;
        // Not joined: there is no seat to reconnect to. Say so, as before 7A.2.
        setStatus(CONNECTION_LOST);
        const lostGen = gen;
        setTimeout(() => {
          if (lostGen === gen) leave(null, 'host-disconnected');
        }, 2000);
      });
      l.start();
    };

    // 7C.2: the relay says the DM's page is away. The peer link to it is dead: drop it (its late
    // events are ignored), keep this relay connection and wait for the host's return.
    const hostWentAway = () => {
      const l = link;
      link = null;
      admitted = false;
      if (l) l.close();
      held = [];
      clearPings();
      markMapDisconnected();
      // Milestone 8: TURN credentials last TURN_CREDENTIAL_TTL_SECONDS (4 h). This relay connection may
      // be older than that, and the host's new offer will use a new peer link: fetch fresh ones now,
      // while the DM's page comes back. They replace the old ones only if they include TURN, so a
      // failed fetch never turns a working relay path into STUN-only.
      resolveIceServers({ relayUrl }).then(({ iceServers: fresh, turn }) => {
        if (!live() || signaling !== sig || !hasTurnServer(fresh)) return;
        iceServers = fresh;
        showTurn(turn);
      });
      adoptable = {
        gen: myGen,
        attach: (t) => {
          if (!live()) return;
          adoptable = null;
          const signals = held;
          held = [];
          attachLink(t);
          for (const data of signals) if (link) link.handleSignal(data);
        },
      };
      recovery.hostAway();
    };

    sig.on('ready', ({ hostAway }) => {
      if (!live()) return;
      diag.roomFound = true;
      if (hostAway) return hostWentAway(); // joined while the host is away: wait on this connection
      attachLink(linkToken);
    });
    sig.on('host-away', () => {
      if (live()) hostWentAway();
    });
    sig.on('signal', ({ from, data }) => {
      if (!live() || from !== 'host') return;
      if (adoptable && adoptable.gen === myGen) {
        // The host is back: its new offer. Held until a peer link is attached to take it.
        if (held.length < MAX_HELD_SIGNALS) held.push(data);
        if (held.length === 1 && !recovery.hostReturned() && adoptable) adoptable.attach(0);
        return;
      }
      if (link) link.handleSignal(data);
    });
    sig.on('closed', ({ error }) => {
      if (!live()) return;
      if (adoptable && adoptable.gen === myGen) {
        // The connection kept while the host was away is gone: expiry, or a network failure.
        adoptable = null;
        held = [];
        if (error) setDetail(`Signaling failure: ${error.message}`);
        const outcome = recovery.signalingClosed(error ? error.code : null);
        if (outcome === 'none') leave(CONNECTION_LOST, 'host-disconnected');
        return;
      }
      if (!error) return;
      if (error.code === 'no-host') diag.roomFound = false;
      setDetail(`Signaling failure: ${error.message}`);
      if (isAttempt()) return recovery.attemptFailed(linkToken, { code: error.code });
      // The host ended the session (the relay says so): definitive, whatever else is going on.
      if (error.code === 'host-left') return endSession(SIGNALING_FAILED['host-left']);
      // The DM's page didn't come back in time (7C.2): definitive too.
      if (error.code === 'host-expired') return endSession(HOST_EXPIRED, 'session-expired');
      if (admitted) return connectionLost();
      if (recovering()) return;
      // Lost after connecting: the host is gone; never connected: the session couldn't be reached.
      if (link && link.opened) return leave(CONNECTION_LOST, 'host-disconnected');
      leave(SIGNALING_FAILED[error.code] || UNABLE_TO_CONNECT, 'unable-to-connect');
    });

    sig.connect();
    renderDiagnostics();
  }

  // One message from the current transport's host. `token`: its recovery attempt (0: none).
  function onMessage(token, data) {
    const parsed = parseHostMessage(data);
    if (!parsed.ok) {
      // Legacy, development only: the Milestone 0 test host's v0 "hello" (no game state).
      const legacy = typeof data === 'string' ? parseChannelMessage(data) : null;
      if (legacy && legacy.ok && legacy.message.type === 'hello') {
        $('ls-received').textContent = legacy.message.text;
        $('ls-hello').classList.remove('d-none');
        diag.lastReceived = legacy.message.text;
        renderDiagnostics();
        return;
      }
      diag.lastProtocolError = parsed.error;
      // A host speaking another protocol version: a different build of the Toolbox.
      if (parsed.error === 'unsupported protocol version' && !diag.versionMismatch) {
        if (recovery.isCurrent(token)) return void recovery.versionMismatch(token);
        diag.versionMismatch = true;
        setStatus(VERSION_MISMATCH);
        setDetail('The host sent a message in another Live Share protocol version.');
      }
      if (parsed.type === 'surface-snapshot') receiver.reject(parsed.error);
      diag.snapshots = receiver.stats();
      if (parsed.type && parsed.type.startsWith('asset-')) diag.assetProtocolErrors = (diag.assetProtocolErrors || 0) + 1;
      renderDiagnostics();
      return;
    }
    const { message } = parsed;
    if (message.type === 'admission-state') {
      if (admitted) return;
      renderRoom(message);
      // A reconnect attempt: the host's room state proves a current session answered; the one
      // rejoin-request goes now (repeated admission states send nothing more).
      recovery.admissionState(token);
    } else if (message.type === 'join-result') {
      if (admitted) return;
      const outcome = recovery.joinResult(token, message);
      if (outcome !== 'ignore') return; // the recovery handled it (its events update the page)
      // Accepted: the host has admitted this connection, so the page follows it. A refusal is shown
      // only as the answer to the request this form is waiting on.
      if (message.accepted) {
        // Only the host's answer is saved: the seat it gave and the credential it issued.
        recovery.joined(message.seat.id, message.credential);
        joinAccepted(message.seat);
      } else if (state === 'joining') joinRefused(message.reason);
    } else if (message.type === 'session-state') {
      if (!admitted) return;
      const map = message.surfaces.find((s) => s.surface === 'battle-map');
      mapShared = !!(map && map.available);
      showMapWaiting();
    } else if (message.type === 'session-ended') {
      // Every reason is definitive: the record goes, and nothing reconnects (not even a reload).
      diag.sessionEnded = message.reason;
      endSession(SESSION_ENDED[message.reason]);
    } else if (message.type === 'surface-snapshot') {
      if (message.surface !== 'battle-map' || !admitted) return;
      receiver.receive(message.snapshot);
      diag.snapshots = receiver.stats();
      renderDiagnostics();
    } else if (message.type === 'asset-meta') {
      if (admitted) assets.handleMeta(message.asset);
    } else if (message.type === 'asset-chunk') {
      if (admitted) assets.handleChunk(message);
    } else if (message.type === 'asset-abort') {
      if (admitted) assets.handleAbort(message);
      diag.assets = assets.stats();
    } else if (message.type === 'map-ping') {
      showPing(message);
    }
  }

  // ---- Start ----
  setState('connecting');
  setStatus('Connecting to the host…');
  // A seat record for this room (a reload): reconnect to it, never showing the join form first.
  if (!recovery.beginFromStorage()) openTransport(0);
  diagnosticsSources.recovery = () => recovery.stats();
  // Counts only, read at each render (7A.3: the reset counters must be current, not as of the last snapshot).
  diagnosticsSources.snapshots = () => receiver.stats();
  diagnosticsSources.assets = () => assets.stats();
  renderDiagnostics();
}

// ---- Start ------------------------------------------------------------------------------------

$('ls-copy-diag').addEventListener('click', () => {
  navigator.clipboard.writeText(JSON.stringify(diag, null, 2)).catch(() => {});
});

if (!relayUrl) {
  const box = $('ls-config-error');
  box.textContent = 'No Live Share relay is configured for this site yet (see relay/README.md).';
  box.classList.remove('d-none');
} else if (typeof RTCPeerConnection === 'undefined') {
  const box = $('ls-config-error');
  box.textContent = 'This browser does not support WebRTC, which Live Share needs.';
  box.classList.remove('d-none');
} else {
  const roomId = readRoomIdFromHash(location.hash);
  if (roomId) initPlayer(roomId);
  else if (location.hash.includes('room=')) {
    const box = $('ls-config-error');
    box.textContent = 'This join link is malformed.';
    box.classList.remove('d-none');
  } else initHost();
}
renderDiagnostics();
