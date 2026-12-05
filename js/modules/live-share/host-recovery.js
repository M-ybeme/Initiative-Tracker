/**
 * Live Share Milestone 7C.2: the session host's refresh-recovery decisions.
 *
 * The Live Share page (js/live-share-host.js) owns the DOM, the HostSession and the session players;
 * this owns what decides whether a session survives the page going away, kept apart so it can be
 * tested with fakes:
 *
 *   inspect()      at startup, once this tab owns Live Share: this tab's recovery record
 *                  (host-recovery-store.js) says resume, nothing, or a record that can't be used
 *                  (corrupt, certainly expired, storage unreadable). An unusable record is removed and
 *                  never partly used; nothing here ever starts a new room by itself.
 *   persist(s)     writes the whole record for the running session { roomId, resumeToken, graceMs,
 *                  admissionState }, after every change that matters. A failed write leaves the live
 *                  session running but makes it unrecoverable: the old record is removed (it would
 *                  restore stale credentials or a dead token) and `available` turns false until a later
 *                  write succeeds.
 *   departing(g)   pagehide of a running session: whether it may be left to the relay's grace (true:
 *                  the record is current; the coordination marker host-recovery-marker.js is written
 *                  for g ms) or must end now (false: recovery unavailable, or ending on purpose).
 *   end(teardown)  explicit End, terminal: the record and the marker are removed FIRST, then the
 *                  network teardown runs. If the browser dies halfway, a reload finds nothing to resume.
 *   newSession()   Start: a fresh session never reuses an old record, token or admission state.
 *   resume(...)    recovery: the admission model is restored and the session players built BEFORE
 *                  the resume socket opens, so no replayed peer can reach an empty model; then the
 *                  relay resume, retried only for network failures and only while the grace may last;
 *                  a refusal (4403) or anything else definitive ends it: record and marker removed,
 *                  'recovery-finished' announced, the failure reported. Never a replacement room.
 *
 * Announcements to other Live Share tabs carry no secret: { type: 'recovery-finished' } only.
 */
import { isLocallyExpired, LOCAL_EXPIRY_SLACK_MS } from './host-recovery-store.js';

// Retries of a resume that failed for a network reason (not a relay answer): short, bounded.
export const RESUME_RETRY_DELAYS_MS = Object.freeze([250, 500, 1000, 2000, 3000, 5000]);
// Relay answers that settle it: never retried with the same token.
export const DEFINITIVE_RESUME_ERRORS = Object.freeze(['resume-refused', 'host-exists', 'host-left', 'host-expired', 'bad-request', 'no-host']);

/**
 * @param {object} options
 * @param {object} options.store     createHostRecoveryStore()
 * @param {object} options.marker    createRecoveryMarker()
 * @param {(message: {type: string}) => void} [options.announce]  tells other Live Share tabs
 */
export function createHostRecovery({ store, marker, announce = () => {}, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), retryDelaysMs = RESUME_RETRY_DELAYS_MS, slackMs = LOCAL_EXPIRY_SLACK_MS } = {}) {
  let available = true; // the record on disk matches the running session
  let terminal = false; // explicit End: nothing may write a record or a marker any more
  let lastKey = null; // what was last written (without savedAt), so identical writes are skipped
  let running = null; // the resume in progress: { cancelled, timer }
  const stats = {
    recoveryRecordPresent: false,
    recoverySaveFailures: 0,
    recoveryUnavailable: false,
    hostResumeAttempts: 0,
    hostResumeSuccess: 0,
    hostResumeFailure: 0,
    lastResumeFailure: null, // a fixed code: 'expired', 'corrupt', 'unavailable', or the relay's error code
  };

  const finished = () => announce({ type: 'recovery-finished' });
  const forget = () => {
    store.clear();
    marker.clear();
    lastKey = null;
    stats.recoveryRecordPresent = false;
  };

  return {
    /** { kind: 'none' } | { kind: 'resume', record } | { kind: 'failed', reason } (record removed). */
    inspect() {
      const loaded = store.load();
      if (loaded.status === 'none') return { kind: 'none' };
      if (loaded.status === 'unavailable') {
        stats.recoveryUnavailable = true;
        stats.lastResumeFailure = 'unavailable';
        return { kind: 'none' }; // nothing can be read: never guess, never start anything
      }
      if (loaded.status === 'corrupt') {
        forget();
        finished();
        stats.lastResumeFailure = 'corrupt';
        return { kind: 'failed', reason: 'corrupt' };
      }
      if (isLocallyExpired(loaded.record, now(), slackMs)) {
        forget();
        finished();
        stats.lastResumeFailure = 'expired';
        return { kind: 'failed', reason: 'expired' };
      }
      stats.recoveryRecordPresent = true;
      return { kind: 'resume', record: loaded.record };
    },

    /** Start: forget any earlier session's record and marker. */
    newSession() {
      this.cancel();
      terminal = false;
      available = true;
      stats.recoveryUnavailable = false;
      forget();
    },

    /**
     * The running session's current state. `force` rewrites it even if unchanged (savedAt: the
     * heartbeat and pagehide). Returns whether the record on disk is now current.
     */
    persist({ roomId, resumeToken, graceMs, admissionState }, { force = false } = {}) {
      if (terminal) return false;
      const key = JSON.stringify([roomId, resumeToken, graceMs, admissionState]);
      if (!force && available && key === lastKey) return true;
      const ok = store.save({ roomId, resumeToken, graceMs, admissionState });
      if (ok) {
        lastKey = key;
        available = true;
        stats.recoveryUnavailable = false;
        stats.recoveryRecordPresent = true;
        return true;
      }
      // A record that no longer matches the session must not be used by a reload.
      stats.recoverySaveFailures += 1;
      available = false;
      stats.recoveryUnavailable = true;
      lastKey = null;
      stats.recoveryRecordPresent = !store.clear();
      return false;
    },

    /** The session can't be recovered (no token from the relay, say): any old record goes. */
    unavailable() {
      available = false;
      stats.recoveryUnavailable = true;
      forget();
    },

    get available() {
      return available && !terminal;
    },

    /** pagehide of a running session. True: leave it to the relay's grace (marker written). */
    departing({ graceMs }) {
      if (terminal || !available) return false;
      marker.write(graceMs);
      return true;
    },

    /** Explicit End: storage first, then `teardown` (players told, relay `end`, links closed). */
    end(teardown = () => {}) {
      terminal = true;
      this.cancel();
      forget();
      finished();
      teardown();
    },

    get ending() {
      return terminal;
    },

    /**
     * Takes the session in `record` back. Synchronously builds the session players from its admission
     * state (createPlayers), then opens the resume (openSession). openSession({ roomId, resumeToken,
     * players, onReady(session), onFailed(error) }) must call exactly one of them per attempt.
     * onResumed(session, players) | onFailed(reason) end it.
     */
    resume(record, { createPlayers, openSession, onResumed, onFailed }) {
      this.cancel();
      const players = createPlayers(record.admissionState); // before any socket: see above
      const deadline = record.savedAt + record.graceMs + slackMs;
      const run = { cancelled: false, timer: null };
      running = run;
      let tries = 0;
      const fail = (reason) => {
        if (run.cancelled) return;
        run.cancelled = true;
        running = null;
        stats.hostResumeFailure += 1;
        stats.lastResumeFailure = reason;
        forget();
        finished();
        onFailed(reason, players);
      };
      const attempt = () => {
        if (run.cancelled) return;
        run.timer = null;
        tries += 1;
        stats.hostResumeAttempts += 1;
        let settled = false;
        openSession({
          roomId: record.roomId,
          resumeToken: record.resumeToken,
          players,
          onReady: (session) => {
            if (settled || run.cancelled) return;
            settled = true;
            run.cancelled = true;
            running = null;
            stats.hostResumeSuccess += 1;
            marker.clear();
            finished();
            onResumed(session, players);
          },
          onFailed: (error) => {
            if (settled || run.cancelled) return;
            settled = true;
            const code = (error && error.code) || 'unknown';
            if (DEFINITIVE_RESUME_ERRORS.includes(code)) return fail(code);
            const delay = retryDelaysMs[Math.min(tries - 1, retryDelaysMs.length - 1)];
            if (tries >= retryDelaysMs.length + 1 || now() + delay >= deadline) return fail(code);
            run.timer = setTimer(attempt, delay);
          },
        });
      };
      attempt();
      return players;
    },

    /** Stops a resume in progress (its late callbacks do nothing). */
    cancel() {
      if (!running) return;
      running.cancelled = true;
      if (running.timer !== null) clearTimer(running.timer);
      running = null;
    },

    /** Counts and fixed codes only: never the room, the token or the admission state. */
    stats: () => ({ ...stats, storage: store.stats(), marker: marker.stats() }),
  };
}
