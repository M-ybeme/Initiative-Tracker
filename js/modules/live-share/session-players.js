/**
 * Live Share Milestone 5B.2: the session host's players. Admission enforced on real peers.
 *
 * The session host page (js/live-share-host.js) creates one of these per started session. It owns:
 *   - the session's one admission model (admission.js): seats, password, lock, credentials. In this
 *     page's memory only; nothing is persisted (host refresh is Milestone 7).
 *   - every player link whose data channel is open: peerId -> { link, closing, ... }, at most
 *     MAX_PLAYER_LINKS (the relay's room size).
 *   - one snapshot sender and one asset sender, which keep independent per-peer state (each peer's
 *     own backpressure flag, asset queue and transfer), so one slow player holds back nobody else.
 *
 * A WebRTC connection is not authorization:
 *   - A peer starts UNADMITTED when its channel opens and is sent only the sanitized admission state.
 *   - It joins with a protocol-v1 join-request / rejoin-request, decided by the model alone.
 *   - Only once admitted is it added to the senders, which send it the current committed publication
 *     at once (after its join-result, on the same ordered channel).
 *   - Every message to a peer, from any sender, goes through one function, send(), which asks the
 *     admission gate (admission-gate.js) with the peer's state derived from the model at that moment
 *     (admittedSeat), never a cached flag. A send without a known type is refused. The senders get a
 *     gated stand-in for the link, never the link itself.
 *   - Every message from a peer is parsed as protocol v1 (anything else, v0 included, is dropped) and
 *     acted on only if the gate accepts its type in the peer's current state.
 *
 * Leaving is not losing the connection:
 *   - leave (a player's message): the seat is released (available again), the credential dies, the
 *     player is told 'left' and its link closed.
 *   - an unexpected close: the seat stays claimed-disconnected, its credential valid for a reclaim.
 *     No timer, no grace period, no automatic reconnect (Milestone 7A.2).
 *   - a reclaim of a seat whose old transport is still open (Milestone 7A.1): the new peer gets the
 *     seat, the old one is dropped from the senders and its link closed quietly (no session-ended).
 *
 * DM actions (kick, reset, disable, password, lock, seats) go through the model; whoever it says
 * must go is sent session-ended with the model's reason, dropped from the senders at once and closed
 * after CLOSE_GRACE_MS (time for the message to arrive; the player closes on it). While closing, a
 * peer's messages are ignored. Unadmitted peers are sent the new admission state when it changes.
 *
 * Session state (5B.3): an admitted player is told whether a Battle Map is shared at all
 * (session-state, right after its join-result, and again whenever that changes), so its page can say
 * "the DM isn't sharing a map yet" instead of loading forever. Admitted players only, like the map.
 *
 * Asynchronous admission (Milestone 7C.1). The model hashes credentials and derives passwords with
 * WebCrypto, so preparing a request is asynchronous (admission.js prepareAdmission); the decision is
 * still one synchronous call (decideAdmission). A join-request or rejoin-request goes on that peer's
 * own queue, and so does everything else the peer sends while one is pending, so they run one at a
 * time in arrival order: a leave or a ping never overtakes the join before it (at most
 * ADMISSION_QUEUE_LIMIT waiting; more are dropped unread). With nothing pending, other messages are
 * handled at once, as before. After every await the peer must still be the same open, not-closing link of a session that has
 * not ended; if not, the request is dropped without a decision (nothing claimed, nothing sent). Other
 * peers and other message types are never held up by a peer's queue. idle() resolves once every queue
 * is empty (tests).
 *
 * Map pings (Milestone 6): an admitted player's map-ping is a point on the shared Battle Map. The host
 * accepts it only while a map is shared and the point lies on it (the committed snapshot's fitted
 * rectangle, the area every player's view is built around), and only within the ping limit, a second
 * limit on top of the inbound one, per player: PING_LIMIT. An accepted ping gets a host id and the
 * pinging seat, taken from the model (never from the message), and goes to every admitted player, the
 * sender included, through send(): never a waiting peer. A ping is an event, not state: nothing keeps
 * it, so it is never in a publication, a save, a snapshot or anything a late joiner is sent. Refused
 * pings get no answer (a player clicking fast is not told off per click) and close no connection.
 */
import { createAdmissionModel } from './admission.js';
import { createAttemptLimiter } from './admission-throttle.js';
import { maySend, mayAccept } from './admission-gate.js';
import { PROTOCOL_V1, encode, parsePlayerMessage, admissionRequestOf, encodeAdmissionState, encodeJoinResult, encodeSessionEnded, encodeMapPing } from './protocol-v1.js';
import { createSnapshotSender } from './snapshot-sender.js';
import { computeViewBox } from './battlemap-view.js';
import { createAssetSender } from './asset-sender.js';

// The most player links one session keeps: the relay's room size (relay/room-core.mjs
// RELAY_LIMITS.maxPeersPerRoom; a unit test checks they agree). The host enforces it too, so a
// misconfigured relay can't make it keep more.
export const MAX_PLAYER_LINKS = 8;
// Messages a peer may send per window before the rest are dropped unread (admission requests have
// their own, tighter limits in the model; asset requests are bounded by the asset sender's queue).
export const INBOUND_LIMIT = Object.freeze({ limit: 100, windowMs: 10000 });
// Map pings a player may make per window (Milestone 6): enough to point at a few spots in a row at
// human speed, while a held-down auto-clicker gets 4 through every 4 s. The rest are dropped unanswered.
export const PING_LIMIT = Object.freeze({ limit: 4, windowMs: 4000 });
// How long a removed player's link stays open for its session-ended to arrive.
export const CLOSE_GRACE_MS = 1000;
// Messages one peer may have waiting behind its pending join or rejoin (7C.1). A player sends one
// request and waits for its answer; more than this is a misbehaving peer, and the rest are dropped unread.
export const ADMISSION_QUEUE_LIMIT = 8;

/**
 * @param {object} options
 * @param {() => object|null} options.getSnapshot    the committed Battle Map snapshot (publication store)
 * @param {(id: string) => object|null} options.getAsset   a committed asset (never a pending one)
 * @param {(id: string) => boolean} options.hasAsset
 * @param {() => void} [options.onChange]            seats, admission or links changed
 * @param {(ping: object) => void} [options.onPing]  an ACCEPTED ping, { surface, id, x, y, seat: { id,
 *                                                   name } } with the seat from the model (2.4.1: for
 *                                                   the DM's Battle Map); never a refused or limited one
 * @param {object} [options.admission]               for tests; one fresh model per session otherwise
 */
export function createSessionPlayers({
  getSnapshot,
  getAsset,
  hasAsset,
  onChange = () => {},
  onPing = () => {},
  admission = createAdmissionModel(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  snapshotOptions = {},
  assetOptions = {},
  now,
} = {}) {
  const peers = new Map(); // peerId -> { id, link, closing, closeTimer, lastAdmissionText, off, queue, queued }
  const inflight = new Set(); // every peer's admission-queue tail, for idle()
  const inbound = createAttemptLimiter({ ...INBOUND_LIMIT, maxKeys: MAX_PLAYER_LINKS * 2, ...(now ? { now } : {}) });
  const pingLimit = createAttemptLimiter({ ...PING_LIMIT, maxKeys: MAX_PLAYER_LINKS * 2, ...(now ? { now } : {}) });
  let lastPingId = 0;
  let ended = false;
  const stats = {
    linksRefused: 0,
    sendsBlocked: 0, // a send the gate refused (should stay 0: nothing asks out of turn)
    messagesDropped: 0, // over the inbound rate
    protocolErrors: 0,
    lastProtocolError: null, // fixed strings only, never a peer's text
    messagesRefused: 0, // valid, but not allowed in the peer's state
    lastRefused: null,
    replaced: 0, // transports closed because a reclaim took their seat (7A.1)
    admissionQueueFull: 0, // messages dropped because the peer had ADMISSION_QUEUE_LIMIT waiting (7C.1)
    admissionAbandoned: 0, // prepared requests dropped because their peer left, closed or the session ended meanwhile
    admissionErrors: 0, // handling a queued message failed (e.g. WebCrypto); nothing more was decided
    passwordErrors: 0, // a password couldn't be set (WebCrypto); the old one stands
    // Map pings (counts only: never a point, a seat or a payload).
    pings: { accepted: 0, limited: 0, refused: 0 }, // refused: no map shared, or the point is off the map
  };

  const stateOf = (peerId) => (admission.admittedSeat(peerId) !== null ? 'admitted' : 'unadmitted');

  // The one way anything reaches a player.
  function send(peer, type, data) {
    if (peers.get(peer.id) !== peer || !maySend(stateOf(peer.id), type)) {
      stats.sendsBlocked += 1;
      return false;
    }
    return peer.link.send(data);
  }

  // What the senders get instead of the link: every send names its type and is gated.
  const gated = (peer) => ({
    send: (data, type) => send(peer, type, data),
    bufferedAmount: () => peer.link.bufferedAmount(),
    on: (type, fn) => peer.link.on(type, fn),
    off: (type, fn) => peer.link.off(type, fn),
  });

  // Whether a Battle Map publication is committed, as the admitted players were last told.
  let mapShared = null;
  const sessionState = () => encode('session-state', { surfaces: [{ surface: 'battle-map', available: !!getSnapshot() }] });

  const snapshots = createSnapshotSender({ getSnapshot, setTimer, clearTimer, ...snapshotOptions });
  const assets = createAssetSender({ protocolVersion: PROTOCOL_V1, getAsset, hasAsset, setTimer, clearTimer, ...assetOptions });

  function sendAdmissionState(peer, encoded) {
    if (peer.closing || stateOf(peer.id) !== 'unadmitted' || peer.lastAdmissionText === encoded.text) return;
    if (send(peer, 'admission-state', encoded.text)) peer.lastAdmissionText = encoded.text;
  }

  // Every waiting peer learns of a change in seats, lock or password requirement.
  function refreshAdmissionState() {
    if (ended) return;
    const encoded = encodeAdmissionState(admission.admissionState());
    if (!encoded.ok) return;
    for (const peer of [...peers.values()]) sendAdmissionState(peer, encoded);
  }

  // A peer the model removed (or that left): no more gameplay traffic, told why, then closed.
  // { now: true } closes at once: a quiet close (no reason) has no message to wait for.
  function disconnect(peer, reason, { now = false } = {}) {
    if (peer.closing) return;
    peer.closing = true;
    pingLimit.clear(peer.id);
    snapshots.removePeer(peer.id);
    assets.removePeer(peer.id);
    if (reason) {
      const encoded = encodeSessionEnded(reason);
      if (encoded.ok) send(peer, 'session-ended', encoded.text);
    }
    if (now) return peer.link.close();
    peer.closeTimer = setTimer(() => {
      peer.closeTimer = null;
      peer.link.close();
    }, CLOSE_GRACE_MS);
  }

  function enforce(effects) {
    for (const { peerId, reason } of (effects && effects.disconnect) || []) {
      const peer = peers.get(peerId);
      if (peer) disconnect(peer, reason);
    }
  }

  // Still the same open link, not being closed, in a session that hasn't ended: checked after every await.
  const current = (peer) => peers.get(peer.id) === peer && !peer.closing && !ended;

  // Prepare (async) then decide (sync), again if the password changed meanwhile (the model says retry).
  async function handleAdmission(peer, message) {
    const request = admissionRequestOf(message);
    let result;
    for (let attempt = 0; ; attempt++) {
      let proof;
      try {
        proof = await admission.prepareAdmission(peer.id, request, { attempt });
      } catch {
        stats.admissionErrors += 1;
        return;
      }
      if (!current(peer)) {
        stats.admissionAbandoned += 1;
        return;
      }
      result = admission.decideAdmission(peer.id, request, proof);
      if (!result.retry) break;
    }
    // join-result carries the seat and the credential only (encodeJoinResult), never result.effects.
    const encoded = encodeJoinResult(result);
    if (encoded.ok) send(peer, 'join-result', encoded.text);
    if (!result.ok) return;
    enforce(result.effects);
    // Admitted: told whether a map is shared, then the senders serve it the current publication.
    const status = sessionState();
    if (status.ok) send(peer, 'session-state', status.text);
    peer.lastAdmissionText = null;
    snapshots.addPeer(peer.id, gated(peer));
    assets.addPeer(peer.id, gated(peer));
    // Milestone 7A.1: a reclaim that took the seat from a transport still open here. The model already
    // gave the seat to this peer and no longer admits the old one (the gate refuses it everything but
    // admission messages from that moment); it leaves the senders and is closed now, quietly: no
    // session-ended, since being replaced by your own reconnect is not a removal. Before the
    // admission-state refresh, so it isn't sent that as a waiting peer. Its link's close callback
    // (detach) then finds a peer the model no longer admits, so it changes no seat.
    for (const oldId of result.effects.replaced || []) {
      const old = peers.get(oldId);
      if (old && old !== peer) {
        stats.replaced += 1;
        disconnect(old, null, { now: true });
      }
    }
    refreshAdmissionState(); // that seat is no longer available to the others
  }

  function handleLeave(peer) {
    if (stateOf(peer.id) === 'admitted') enforce(admission.peerLeft(peer.id));
    else disconnect(peer, null);
    refreshAdmissionState();
  }

  // Where a ping may land: the committed Battle Map snapshot's fitted rectangle (the map surface and
  // everything on it, padded by a cell: what each player's view is built around), or null when no map
  // is shared. Player-safe published data only, never the Battle Map's own state. Fails closed.
  function sharedMapArea() {
    try {
      const snapshot = getSnapshot();
      return snapshot ? computeViewBox(snapshot) : null;
    } catch {
      return null;
    }
  }

  // An admitted player's ping: limited, checked against the shared map, then sent to every admitted
  // player (the sender too) as the host's event, with the seat the model says this peer holds.
  function handlePing(peer, message) {
    if (!pingLimit.allowed(peer.id)) {
      stats.pings.limited += 1;
      return;
    }
    pingLimit.record(peer.id);
    const seatId = admission.admittedSeat(peer.id);
    const seat = seatId === null ? null : admission.seats().find((s) => s.id === seatId);
    const box = sharedMapArea();
    const { x, y } = message;
    if (!seat || !box || x < box.x || y < box.y || x > box.x + box.w || y > box.y + box.h) {
      stats.pings.refused += 1;
      return;
    }
    const id = ++lastPingId;
    const encoded = encodeMapPing({ surface: message.surface, id, x, y, seat });
    if (!encoded.ok) return;
    stats.pings.accepted += 1;
    for (const p of [...peers.values()]) if (!p.closing && stateOf(p.id) === 'admitted') send(p, 'map-ping', encoded.text);
    // The DM's map too (2.4.1): the same accepted event, the seat as the model has it.
    try {
      onPing({ surface: message.surface, id, x, y, seat: { id: seat.id, name: seat.name } });
    } catch {
      // The page's presentation of a ping never affects the session.
    }
  }

  function receive(peer, data) {
    if (peers.get(peer.id) !== peer || peer.closing || ended) return;
    if (!inbound.allowed(peer.id)) {
      stats.messagesDropped += 1;
      return;
    }
    inbound.record(peer.id);
    const parsed = parsePlayerMessage(data);
    if (!parsed.ok) {
      stats.protocolErrors += 1;
      stats.lastProtocolError = parsed.error;
      return;
    }
    const { message } = parsed;
    // A join or rejoin is prepared asynchronously (7C.1). While one is pending, everything else from this
    // peer waits behind it, so the channel's order holds (a leave or a ping never overtakes a join).
    if (message.type === 'join-request' || message.type === 'rejoin-request' || peer.queued > 0) return enqueue(peer, message);
    dispatch(peer, message);
  }

  // A parsed message, in its turn: the gate decides by the peer's state now. Synchronous, except a join
  // or rejoin, for which it returns the promise of its handling.
  function dispatch(peer, message) {
    const state = stateOf(peer.id);
    if (!mayAccept(state, message.type)) {
      stats.messagesRefused += 1;
      stats.lastRefused = `${message.type} while ${state}`;
      return;
    }
    // Only admission changes are news to the page (an asset request is not: the DM's seat list must not
    // be rebuilt under the pointer for every request during a transfer).
    if (message.type === 'asset-request') return assets.request(peer.id, message.assetIds);
    if (message.type === 'map-ping') return handlePing(peer, message); // not news to the DM's page either
    if (message.type === 'join-request' || message.type === 'rejoin-request') {
      return handleAdmission(peer, message).then(() => {
        if (!ended) onChange();
      });
    }
    if (message.type === 'leave') handleLeave(peer);
    onChange();
  }

  // One peer's messages, in order, one at a time, while it has a join or rejoin pending (7C.1).
  function enqueue(peer, message) {
    if (peer.queued >= ADMISSION_QUEUE_LIMIT) {
      stats.admissionQueueFull += 1;
      return;
    }
    peer.queued += 1;
    const run = async () => {
      try {
        if (current(peer)) await dispatch(peer, message);
      } catch {
        stats.admissionErrors += 1; // never left as an unhandled rejection; nothing more was decided
      } finally {
        peer.queued -= 1;
      }
    };
    const tail = peer.queue.then(run);
    peer.queue = tail;
    inflight.add(tail);
    tail.finally(() => inflight.delete(tail));
  }

  // A DM action: the model decides, whoever it removes is disconnected, waiting peers are updated.
  const dmAction =
    (fn) =>
    (...args) => {
      const result = fn(...args);
      if (result && result.disconnect) enforce(result);
      refreshAdmissionState();
      onChange();
      return result;
    };

  return {
    /** A player's data channel opened: it is registered unadmitted and sent the admission state. */
    attach(peerId, link) {
      if (ended || peers.has(peerId) || peers.size >= MAX_PLAYER_LINKS) {
        stats.linksRefused += 1;
        link.close();
        return false;
      }
      const peer = { id: peerId, link, closing: false, closeTimer: null, lastAdmissionText: null, off: null, queue: Promise.resolve(), queued: 0 };
      const onMessage = ({ data }) => receive(peer, data);
      link.on('message', onMessage);
      peer.off = () => link.off('message', onMessage);
      peers.set(peerId, peer);
      const encoded = encodeAdmissionState(admission.admissionState());
      if (encoded.ok) sendAdmissionState(peer, encoded);
      onChange();
      return true;
    },

    /**
     * The player's link closed or it left the relay. If it was admitted and nothing removed it first,
     * its seat stays claimed-disconnected (reclaimable with its credential).
     */
    detach(peerId) {
      const peer = peers.get(peerId);
      if (!peer) return;
      peers.delete(peerId);
      peer.off();
      if (peer.closeTimer !== null) clearTimer(peer.closeTimer);
      snapshots.removePeer(peerId);
      assets.removePeer(peerId);
      inbound.clear(peerId);
      pingLimit.clear(peerId);
      if (!ended) admission.peerDisconnected(peerId);
      refreshAdmissionState();
      onChange();
    },

    /** The host committed a new publication: admitted players get it now, and stale transfers end. */
    committed() {
      if (ended) return;
      const shared = !!getSnapshot();
      if (shared !== mapShared) {
        mapShared = shared;
        const status = sessionState();
        for (const peer of [...peers.values()]) if (status.ok && !peer.closing && stateOf(peer.id) === 'admitted') send(peer, 'session-state', status.text);
      }
      snapshots.sendNow();
      assets.assetsChanged();
    },

    // ---- DM actions (each throws on bad input, as the model does) -----------------------------------
    createSeat: dmAction((name) => admission.createSeat(name)),
    renameSeat: dmAction((seatId, name) => admission.renameSeat(seatId, name)),
    enableSeat: dmAction((seatId) => admission.enableSeat(seatId)),
    disableSeat: dmAction((seatId) => admission.disableSeat(seatId)),
    kickSeat: dmAction((seatId) => admission.kickSeat(seatId)),
    resetSeat: dmAction((seatId) => admission.resetSeat(seatId)),
    /**
     * Asynchronous (7C.1): a new password is derived before it applies (null applies at once). Rejects
     * on bad input; if derivation fails the old password stands and this rejects too. The last call wins.
     */
    async setPassword(value) {
      const pending = admission.setPassword(value); // validates and, for null, applies synchronously
      if (!ended) {
        refreshAdmissionState();
        onChange();
      }
      try {
        await pending;
      } catch (err) {
        if (!['bad password', 'the session has ended'].includes(err && err.message)) stats.passwordErrors += 1;
        throw err;
      }
      if (!ended) {
        refreshAdmissionState();
        onChange();
      }
    },
    setLocked: dmAction((value) => admission.setLocked(value)),

    /**
     * The session ends: every open link (admitted or not) is told 'ended', the model discards every
     * seat, credential and password, and the senders stop. The caller closes the links (HostSession).
     */
    end() {
      if (ended) return;
      admission.endSession();
      ended = true;
      const encoded = encodeSessionEnded('ended');
      for (const peer of [...peers.values()]) {
        snapshots.removePeer(peer.id);
        assets.removePeer(peer.id);
        if (!peer.closing && encoded.ok) send(peer, 'session-ended', encoded.text);
        peer.off();
        if (peer.closeTimer !== null) clearTimer(peer.closeTimer);
      }
      peers.clear();
      inbound.clear();
      pingLimit.clear();
      snapshots.dispose();
      assets.dispose();
      onChange();
    },

    get ended() {
      return ended;
    },

    /** Resolves once no peer has an admission message waiting or running (7C.1; for tests). */
    async idle() {
      while (inflight.size) await Promise.allSettled([...inflight]);
    },

    /** The DM's seat list (admission.js seats(): no credentials, no password). */
    seats: () => admission.seats(),
    admissionState: () => admission.admissionState(),
    /** 7C.2: the admission model's recovery record (verifiers only; admission.js), null once ended. */
    exportRecoveryState: () => (ended ? null : admission.exportRecoveryState()),
    /**
     * Open links: admitted players (the player count surfaces see), players waiting to join, and links
     * being closed (removed, told why, not yet closed), which are neither.
     */
    counts() {
      let admitted = 0;
      let closing = 0;
      for (const peer of peers.values()) {
        if (peer.closing) closing += 1;
        else if (stateOf(peer.id) === 'admitted') admitted += 1;
      }
      return { links: peers.size, admitted, waiting: peers.size - admitted - closing, closing };
    },
    /** 'admitted' | 'unadmitted' | null (no such open link). */
    peerState: (peerId) => (peers.has(peerId) ? stateOf(peerId) : null),

    /** Counts and states only: never a credential, the password or message content. */
    diagnostics() {
      return { ...this.counts(), ...stats, pings: { ...stats.pings }, admission: admission.diagnostics(), snapshots: snapshots.diagnostics(), assets: assets.diagnostics() };
    },
  };
}
