/**
 * Live Share Milestone 7A.2: when a player's automatic reconnect tries again.
 *
 * A bounded, visibility-aware retry loop with one attempt at a time. It knows nothing about networks:
 * it calls run(token) to start an attempt, and the caller reports how that attempt ended with
 * finished(token, ok). A token that is not the current attempt's is ignored, so a late report from an
 * abandoned attempt can't start, stop or count anything.
 *
 *   delays     RETRY_DELAYS_MS after each failure (0.5 s, 1 s, 2 s, 4 s, 8 s, 15 s), then 15 s steady,
 *              each ±20 % (RETRY_JITTER) so many players don't retry in lockstep.
 *   budget     VISIBLE_BUDGET_MS of retrying while the page is visible; time while it is hidden doesn't
 *              count. Once spent, the next failure ends the cycle: onExhausted() (the page shows
 *              "Couldn't reconnect" with Try again). Nothing is deleted: running out of time is not
 *              proof the credential is bad.
 *   hidden     no attempt is scheduled while the page is hidden (a background phone tab isn't woken
 *              every few seconds); an attempt already running is allowed to finish. When the page is
 *              visible again an attempt starts at once and the backoff starts over.
 *   wake()     the browser came back online, or the page became visible: try now, unless an attempt is
 *              running (no second, overlapping attempt) or the page is hidden.
 *   restart()  a fresh cycle and budget, at once (Try again; coming back online after giving up).
 *   cancel()   stop: no timer, and the running attempt's token is dead.
 */

export const RETRY_DELAYS_MS = Object.freeze([500, 1000, 2000, 4000, 8000, 15000]);
export const RETRY_JITTER = 0.2;
export const VISIBLE_BUDGET_MS = 120000;

/** The delay before retry number `index` (0-based), with `r` in [0, 1) choosing the jitter. */
export function retryDelay(index, r) {
  const base = RETRY_DELAYS_MS[Math.min(index, RETRY_DELAYS_MS.length - 1)];
  return Math.round(base * (1 + (r * 2 - 1) * RETRY_JITTER));
}

/**
 * @param {object} options
 * @param {(token: number) => void} options.run     start an attempt; report it with finished(token, ok)
 * @param {() => void} [options.onExhausted]       the budget ran out and the last attempt failed
 * @param {boolean} [options.hidden]               whether the page starts hidden
 */
export function createReconnectScheduler({
  run,
  onExhausted = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = t => clearTimeout(t),
  now = () => Date.now(),
  random = Math.random,
  hidden: startHidden = false,
} = {}) {
  // 'idle' (no cycle), 'waiting' (a retry is scheduled), 'running' (an attempt is in flight),
  // 'paused' (due, but the page is hidden), 'exhausted' (gave up; Try again restarts).
  let state = 'idle';
  let hidden = !!startHidden;
  let timer = null;
  let token = 0; // the running attempt's, or 0
  let seq = 0;
  let index = 0; // retries scheduled in this cycle (picks the delay)
  let visibleMs = 0; // visible time spent in this cycle before visibleSince
  let visibleSince = null; // when the current visible stretch began (null while hidden or idle)
  const stats = { attempts: 0, cycles: 0, exhausted: 0 };

  const clear = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const spent = () => visibleMs + (visibleSince === null ? 0 : now() - visibleSince);
  const beginCycle = () => {
    clear();
    index = 0;
    visibleMs = 0;
    visibleSince = hidden ? null : now();
    stats.cycles += 1;
  };

  function runNow() {
    clear();
    if (state === 'running') return; // one attempt at a time
    state = 'running';
    token = ++seq;
    stats.attempts += 1;
    run(token);
  }

  function schedule() {
    clear();
    if (hidden) {
      state = 'paused';
      return;
    }
    state = 'waiting';
    timer = setTimer(
      () => {
        timer = null;
        if (state === 'waiting') runNow();
      },
      retryDelay(index, random())
    );
    index += 1;
  }

  return {
    /** A new cycle: the first attempt at once (`immediate`) or after the first delay. */
    start({ immediate = false } = {}) {
      if (state === 'running') token = 0; // a stale attempt from an earlier cycle no longer counts
      state = 'idle';
      beginCycle();
      if (immediate && !hidden) runNow();
      else schedule();
    },

    /** How attempt `t` ended. Ignored unless it is the running attempt. */
    finished(t, ok) {
      if (state !== 'running' || t !== token) return;
      token = 0;
      if (ok) {
        clear();
        state = 'idle';
        if (visibleSince !== null) visibleSince = null;
        return;
      }
      if (spent() >= VISIBLE_BUDGET_MS) {
        state = 'exhausted';
        visibleSince = null;
        stats.exhausted += 1;
        onExhausted();
        return;
      }
      schedule();
    },

    /** Online again, or visible again: try now if a retry is due or waiting. */
    wake() {
      if (state !== 'waiting' && state !== 'paused') return;
      if (hidden) return; // paused until the page is shown (which wakes it)
      index = 0;
      runNow();
    },

    /** A fresh cycle and budget, trying at once (Try again; online after giving up). */
    restart() {
      if (state === 'running') return; // the running attempt is the retry
      state = 'idle';
      beginCycle();
      runNow();
    },

    /** The page's visibility changed. */
    setHidden(value) {
      const next = !!value;
      if (next === hidden) return;
      hidden = next;
      const active = state === 'waiting' || state === 'running' || state === 'paused';
      if (hidden) {
        if (visibleSince !== null) visibleMs += now() - visibleSince;
        visibleSince = null;
        if (state === 'waiting') {
          clear();
          state = 'paused';
        }
        return;
      }
      if (active) visibleSince = now();
      if (state === 'paused' || state === 'waiting') this.wake();
    },

    /** Stop. The running attempt's token is dead; nothing else runs until start() or restart(). */
    cancel() {
      clear();
      token = 0;
      state = 'idle';
      visibleSince = null;
    },

    /** Whether `t` is the attempt running now. */
    isCurrent(t) {
      return state === 'running' && t === token && t !== 0;
    },

    get state() {
      return state;
    },

    /** Counts and the state only. */
    stats() {
      return { state, ...stats, pending: timer !== null ? 1 : 0 };
    },
  };
}
