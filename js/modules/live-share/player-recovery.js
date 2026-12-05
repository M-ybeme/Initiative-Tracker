/**
 * Live Share Milestone 7A.2: the player's automatic seat recovery (page reload, lost connection).
 *
 * The decisions, kept apart from the page's DOM and WebRTC so they can be tested on their own. The
 * page (js/live-share-dev.js) owns the transports and the screen; this owns:
 *   - the recovery record (seat-recovery-store.js): written only from the host's accepted join-result,
 *     replaced by every reclaim's rotated credential, cleared on every definitive end;
 *   - the retry loop (reconnect-scheduler.js) and each attempt's identity (its token);
 *   - exactly one rejoin-request per attempt, sent only after that attempt's transport has received
 *     the host's admission-state (proof a current host session answered), however many arrive;
 *   - what each outcome means: TRANSIENT (keep the record, try again later) or DEFINITIVE (clear the
 *     record, stop), from the explicit tables below, never from prose;
 *   - a deadline per attempt (ATTEMPT_TIMEOUT_MS), so no stage can hang and block later retries.
 *
 * The host stays the authority. Nothing here assumes a reclaim succeeded before the accepted
 * join-result arrives; an old credential the host has rotated or invalidated is answered
 * 'invalid-credential', which clears the record, so a stale credential never loops.
 *
 * Mode: 'idle' (no recovery running: not joined, joined and healthy, or after a definitive end),
 * 'recovering' (a reconnect cycle is running), 'host-away' (7C.2: the relay says the DM's page is
 * away and may come back; nothing retries, the relay connection is kept and waits), 'terminal' (the
 * player left or was removed, or the session ended: nothing in this page will reconnect again, even if
 * clearing storage failed).
 *
 * Host away (Milestone 7C.2, recovery rooms of 7B). The relay keeps a recovery room for its grace when
 * the DM's page goes away, and tells its peers (`host-away`, or `welcome.hostAway` to a peer arriving
 * meanwhile). Then hostAway(): no retry loop, no deadline; the page keeps its relay socket. The resumed
 * host's fresh offer arrives on that same socket: hostReturned() starts one recovery attempt that
 * ADOPTS it (the page's openAttempt is told so) instead of opening a new one; the rejoin then goes as
 * usual. If the host doesn't come back the relay closes with 4408 'host-expired': definitive, the
 * record is cleared ('expired'). A room without a host (4404 'no-host') is still definitive: a
 * recovery room in grace keeps its peers and accepts new ones, so 'no-host' means no session.
 */
import { createReconnectScheduler } from './reconnect-scheduler.js';

// The page's own connection timeout (PeerLink connectTimeoutMs, 20 s by default) bounds ICE and the
// data channel; this bounds the whole attempt, admission included, with a little margin.
export const ATTEMPT_TIMEOUT_MS = 25000;

/**
 * Every rejoin refusal (protocol-v1 JOIN_REJECT_REASONS), as admission.js gives it for a rejoin:
 *   'transient'  keep the record, this attempt failed, retry on schedule;
 *   'restore'    definitive: the seat can't be restored (record cleared; the normal join form);
 *   'ended'      definitive: the session is over (record cleared; the ended screen).
 * The host's rejoin path answers only malformed-request, throttled, session-ended, already-admitted and
 * invalid-credential; the others are mapped too, so an older or different host can't make it loop.
 */
export const REJOIN_REFUSALS = Object.freeze({
  'invalid-credential': 'restore', // rotated (another tab or device won), kicked, reset, disabled, left, another session
  'malformed-request': 'restore', // the host can't read this record: it never will
  'unknown-seat': 'restore',
  'seat-disabled': 'restore',
  'room-locked': 'restore', // a reclaim is allowed while locked; a host refusing it won't restore this seat
  'bad-password': 'restore', // likewise: a reclaim needs no password
  'session-ended': 'ended',
  throttled: 'transient', // too many requests from this connection: a later one may pass
  'already-admitted': 'transient', // impossible from a fresh connection; a new one (new peer id) is the deterministic way out
  'seat-unavailable': 'transient', // only a host older than 7A.1, while it still sees the old connection; it frees up
});

/**
 * Every way an attempt's relay connection can close (signaling-client.js error codes):
 *   'transient' keep the record and retry; 'gone' definitive: the session isn't running (record
 *   cleared); 'ended' definitive: the host ended it (record cleared).
 * room-full is transient on purpose: the replaced connection can still hold one of the relay's 8
 * player places for a moment while this one starts (7A.1), and the relay's capacity is unchanged.
 */
export const SIGNALING_CLOSES = Object.freeze({
  'host-left': 'ended',
  'host-expired': 'expired', // 7C.2: the DM's page didn't come back within the relay's grace
  'no-host': 'gone', // today's relay: no host, no room (7B refines this for opt-in recovery rooms)
  'room-full': 'transient',
  'rate-limited': 'transient',
  'bad-request': 'transient',
  'too-large': 'transient',
  'host-exists': 'transient',
  timeout: 'transient',
});
export const classifyRejoinRefusal = reason =>
  Object.prototype.hasOwnProperty.call(REJOIN_REFUSALS, reason)
    ? REJOIN_REFUSALS[reason]
    : 'restore';
// Network errors without a relay code (the socket failed, was cut, or never opened) are transient.
export const classifySignalingClose = code =>
  Object.prototype.hasOwnProperty.call(SIGNALING_CLOSES, code)
    ? SIGNALING_CLOSES[code]
    : 'transient';

/**
 * @param {object} options
 * @param {string} options.roomId
 * @param {object} options.store                      createSeatRecoveryStore()
 * @param {(token: number) => void} options.openAttempt   tear down any transport, open a fresh one for `token`
 * @param {() => void} options.closeAttempt          tear down the current transport
 * @param {(token: number, fields: {seatId: string, credential: string}) => boolean} options.sendRejoin
 * @param {(event: string, detail?: object) => void} options.onEvent
 *        'reconnecting' {reload}, 'recovered' {seat}, 'failed', 'seat-not-restored', 'ended' {reason},
 *        'gone' {code}, 'version-mismatch', 'host-away' {seat}, 'expired'
 */
export function createPlayerRecovery({
  roomId,
  store,
  openAttempt,
  closeAttempt,
  sendRejoin,
  onEvent = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = t => clearTimeout(t),
  attemptTimeoutMs = ATTEMPT_TIMEOUT_MS,
  hidden = false,
  scheduler: schedulerOptions = {},
} = {}) {
  let mode = 'idle';
  let record = null; // the record this cycle reclaims with (seatId, credential)
  let rejoinSent = 0; // the token of the attempt that sent its rejoin-request (one per attempt)
  let deadline = null;
  const stats = {
    reconnectAttempts: 0,
    reconnectSucceeded: 0,
    reconnectFailed: 0,
    automaticRejoinSent: 0,
    saveFailed: 0,
    hostAway: 0, // times the relay said the DM's page was away (7C.2)
    hostReturned: 0, // times a resumed host's offer was taken on the kept relay connection
  };

  const clearDeadline = () => {
    if (deadline !== null) clearTimer(deadline);
    deadline = null;
  };
  const scheduler = createReconnectScheduler({
    setTimer,
    clearTimer,
    hidden,
    ...schedulerOptions,
    run(token) {
      stats.reconnectAttempts += 1;
      rejoinSent = 0;
      clearDeadline();
      deadline = setTimer(() => {
        deadline = null;
        fail(token);
      }, attemptTimeoutMs);
      openAttempt(token);
    },
    onExhausted() {
      stats.reconnectFailed += 1;
      onEvent('failed');
    },
  });
  const current = token => mode === 'recovering' && scheduler.isCurrent(token);

  function fail(token) {
    if (!current(token)) return;
    clearDeadline();
    closeAttempt();
    scheduler.finished(token, false);
  }

  // A definitive end of recovery: the record goes, nothing retries. `next`: 'idle' leaves the page
  // free to use the current connection for a normal join (seat-not-restored); 'terminal' ends it.
  function stop(next, { keepRecord = false } = {}) {
    clearDeadline();
    scheduler.cancel();
    rejoinSent = 0;
    record = null;
    if (!keepRecord) store.clear(roomId);
    mode = next;
  }

  // A relay close that settles it: 'expired', 'ended' (the host left) or 'gone'.
  function definitive(kind, code) {
    stop('terminal');
    if (kind === 'expired') onEvent('expired');
    else if (kind === 'ended') onEvent('ended', { reason: 'host-left' });
    else onEvent('gone', { code });
    return kind;
  }

  function begin({ reload }) {
    record = store.load(roomId);
    if (!record) return false;
    mode = 'recovering';
    onEvent('reconnecting', { reload });
    scheduler.start({ immediate: reload });
    return true;
  }

  return {
    /** Page start: with a valid record for this room, recovery begins at once. */
    beginFromStorage() {
      if (mode !== 'idle') return false;
      return begin({ reload: true });
    },

    /** The host accepted a normal join: its seat and credential are saved. Returns whether stored. */
    joined(seatId, credential) {
      if (mode === 'terminal') return false;
      const saved = store.save(roomId, seatId, credential);
      if (!saved) stats.saveFailed += 1;
      return saved;
    },

    /**
     * The admitted connection was lost (not a removal, not a leave). Recovery starts if there is a
     * record; returns whether it did (if not, the page shows the connection as lost, as before).
     */
    connectionLost() {
      if (mode !== 'idle') return mode === 'recovering' || mode === 'host-away';
      return begin({ reload: false });
    },

    /**
     * 7C.2: the relay says the host is away (and may come back). Any retry or attempt stops; the page
     * keeps its relay connection and waits. Works with or without a seat (a player still joining waits
     * too). Returns false once terminal.
     */
    hostAway() {
      if (mode === 'terminal') return false;
      clearDeadline();
      scheduler.cancel();
      rejoinSent = 0;
      if (!record) record = store.load(roomId);
      mode = 'host-away';
      stats.hostAway += 1;
      onEvent('host-away', { seat: !!record });
      return true;
    },

    /**
     * 7C.2: the resumed host's offer arrived on the kept relay connection. With a seat record, one
     * recovery attempt starts at once and the page's openAttempt(token) must adopt that connection
     * (it is told by the caller); returns true. Without one, returns false: the page joins normally.
     */
    hostReturned() {
      if (mode !== 'host-away') return false;
      if (!record) {
        mode = 'idle';
        return false;
      }
      stats.hostReturned += 1;
      mode = 'recovering';
      onEvent('reconnecting', { reload: true });
      // At once, even in a hidden tab: the host's offer is already waiting on the kept connection.
      scheduler.restart();
      return true;
    },

    /**
     * 7C.2: the relay connection kept while the host was away closed (`code`: its signaling error code,
     * null for a network failure). 'expired' (4408: the host didn't come back), 'ended' or 'gone' are
     * definitive (record cleared, terminal, the event told). Otherwise, with a seat record, the ordinary
     * reconnect cycle starts ('retry': a new connection finds the host away again, or back); without
     * one, 'none' (the page shows the connection as lost). 'ignore' unless the host is away.
     */
    signalingClosed(code = null) {
      if (mode !== 'host-away') return 'ignore';
      const kind = code ? classifySignalingClose(code) : 'transient';
      if (kind !== 'transient') return definitive(kind, code);
      if (!record) {
        mode = 'idle';
        return 'none';
      }
      mode = 'recovering';
      onEvent('reconnecting', { reload: false });
      scheduler.start();
      return 'retry';
    },

    /** An attempt's connection got the host's admission-state: the one rejoin-request, once. */
    admissionState(token) {
      if (!current(token) || rejoinSent === token || !record) return false;
      rejoinSent = token;
      const sent = sendRejoin(token, { seatId: record.seatId, credential: record.credential });
      if (sent) stats.automaticRejoinSent += 1;
      else fail(token);
      return sent;
    },

    /**
     * An attempt's connection got a join-result. Returns what the page should do: 'ignore' (not this
     * recovery's), 'accepted' (admitted again: the rotated credential is already saved), 'retry'
     * (transient), 'seat-not-restored' or 'ended' (definitive; the record is gone).
     */
    joinResult(token, message) {
      if (!current(token) || rejoinSent !== token) return 'ignore';
      if (message.accepted) {
        // The old credential died on the host when this one was issued: replace it before anything else.
        const saved = store.save(roomId, message.seat.id, message.credential);
        if (!saved) stats.saveFailed += 1;
        clearDeadline();
        scheduler.finished(token, true);
        mode = 'idle';
        record = null;
        rejoinSent = 0;
        stats.reconnectSucceeded += 1;
        onEvent('recovered', { seat: message.seat, saved });
        return 'accepted';
      }
      const kind = classifyRejoinRefusal(message.reason);
      if (kind === 'transient') {
        fail(token);
        return 'retry';
      }
      if (kind === 'ended') {
        stop('terminal');
        onEvent('ended', { reason: 'ended' });
        return 'ended';
      }
      stop('idle'); // this connection stays open: the player may join normally from here
      onEvent('seat-not-restored');
      return 'seat-not-restored';
    },

    /** An attempt's connection failed or closed before it was admitted again. */
    attemptFailed(token, { code = null } = {}) {
      if (!current(token)) return 'ignore';
      const kind = code ? classifySignalingClose(code) : 'transient';
      if (kind === 'transient') {
        fail(token);
        return 'retry';
      }
      return definitive(kind, code);
    },

    /**
     * The host speaks another protocol version: this page can't reclaim anything from it, so it stops
     * for good (terminal, in memory). The record is KEPT: the host still honors the credential, and the
     * page tells the player to reload, which loads a matching build that can reclaim the seat.
     */
    versionMismatch(token) {
      if (!current(token)) return false;
      closeAttempt();
      stop('terminal', { keepRecord: true });
      onEvent('version-mismatch');
      return true;
    },

    /**
     * The player left, was removed, or the session ended (any session-ended reason, Leave). The record
     * is cleared and nothing in this page reconnects again, even if clearing storage failed.
     * Returns whether storage no longer holds a record.
     */
    terminal() {
      clearDeadline();
      scheduler.cancel();
      rejoinSent = 0;
      record = null;
      mode = 'terminal';
      return store.clear(roomId);
    },

    /** Try again (after "Couldn't reconnect"): a fresh retry budget, at once. */
    retry() {
      if (mode !== 'recovering') return false;
      if (!record) record = store.load(roomId);
      if (!record) {
        stop('terminal');
        onEvent('seat-not-restored');
        return false;
      }
      onEvent('reconnecting', { reload: false });
      scheduler.restart();
      return true;
    },

    /** The browser says it is online again. Not proof the relay is reachable: just a reason to try. */
    online() {
      if (mode !== 'recovering') return;
      if (scheduler.state === 'exhausted') this.retry();
      else scheduler.wake();
    },

    /** The page was hidden or shown: retries pause while hidden and resume at once when shown. */
    setHidden(value) {
      scheduler.setHidden(value);
    },

    /** Whether `token` is the attempt running now (the page ignores every other transport's events). */
    isCurrent: current,

    get mode() {
      return mode;
    },

    /** Counts and states only: never a credential, a seat id or the storage contents. */
    stats() {
      return {
        mode,
        ...stats,
        recoveryRecordPresent: mode === 'recovering' || mode === 'host-away' ? !!record : null,
        scheduler: scheduler.stats(),
        storageErrors: store.stats().storageErrors,
      };
    },
  };
}
