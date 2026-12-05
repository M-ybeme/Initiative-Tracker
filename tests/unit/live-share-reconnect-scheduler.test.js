/**
 * Live Share Milestone 7A.2: when a player's automatic reconnect tries again (reconnect-scheduler.js),
 * on a manual clock.
 *
 * What it proves: the backoff sequence and its jitter bounds; one attempt at a time; a stale attempt's
 * report changes nothing; nothing is scheduled while hidden and hidden time doesn't spend the budget;
 * the visible budget ends the cycle once (onExhausted), and restart gives a fresh one; cancel leaves no
 * timer and kills the running token.
 */
import { describe, it, expect } from 'vitest';
import { createReconnectScheduler, retryDelay, RETRY_DELAYS_MS, RETRY_JITTER, VISIBLE_BUDGET_MS } from '../../js/modules/live-share/reconnect-scheduler.js';

// A manual clock: timers run only when advanced past their due time.
function clock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: t + ms, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    pending: () => [...timers.values()].map((x) => x.ms),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
  };
}

function setup(options = {}) {
  const c = clock();
  const runs = [];
  let exhausted = 0;
  const s = createReconnectScheduler({
    run: (token) => runs.push(token),
    onExhausted: () => (exhausted += 1),
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    now: c.now,
    random: () => 0.5, // no jitter
    ...options,
  });
  return { c, s, runs, exhausted: () => exhausted };
}

describe('reconnect scheduler (7A.2)', () => {
  it('retryDelay: 0.5 s, 1 s, 2 s, 4 s, 8 s, 15 s, then 15 s steady, each within ±20 %', () => {
    expect(RETRY_DELAYS_MS).toEqual([500, 1000, 2000, 4000, 8000, 15000]);
    expect(RETRY_JITTER).toBe(0.2);
    expect([0, 1, 2, 3, 4, 5, 6, 50].map((i) => retryDelay(i, 0.5))).toEqual([500, 1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    expect(retryDelay(0, 0)).toBe(400);
    expect(retryDelay(0, 0.999999)).toBe(600);
    expect(retryDelay(5, 0)).toBe(12000);
    expect(retryDelay(5, 0.999999)).toBe(18000);
  });

  it('start({immediate}) runs at once; start() waits for the first delay; failures back off in sequence', () => {
    const a = setup();
    a.s.start({ immediate: true });
    expect(a.runs).toEqual([1]);
    expect(a.s.state).toBe('running');

    const b = setup();
    b.s.start();
    expect(b.runs).toEqual([]);
    expect(b.c.pending()).toEqual([500]);
    b.c.advance(500);
    expect(b.runs).toEqual([1]);
    const delays = [];
    for (let i = 0; i < 6; i++) {
      b.s.finished(b.runs.at(-1), false);
      delays.push(...b.c.pending());
      b.c.advance(b.c.pending()[0]);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });

  it('one attempt at a time: wake, restart and timers never start a second while one runs', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.wake();
    s.restart();
    c.advance(60000);
    expect(runs).toEqual([1]);
    expect(c.pending()).toEqual([]);
  });

  it('a stale or unknown token changes nothing', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.finished(1, false); // attempt 1 failed: retry scheduled
    c.advance(500); // attempt 2 runs
    expect(runs).toEqual([1, 2]);
    s.finished(1, false); // late report from attempt 1
    s.finished(1, true);
    s.finished(99, false);
    expect(s.state).toBe('running');
    expect(s.isCurrent(2)).toBe(true);
    expect(s.isCurrent(1)).toBe(false);
    expect(s.isCurrent(0)).toBe(false);
  });

  it('success ends the cycle with no timer left', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.finished(1, true);
    expect(s.state).toBe('idle');
    c.advance(600000);
    expect(runs).toEqual([1]);
    expect(s.stats()).toMatchObject({ state: 'idle', pending: 0, attempts: 1, cycles: 1, exhausted: 0 });
  });

  it('hidden: nothing is scheduled (paused); visible again tries at once and the backoff starts over', () => {
    const { s, c, runs } = setup({ hidden: true });
    s.start({ immediate: true });
    expect(runs).toEqual([]);
    expect(s.state).toBe('paused');
    expect(c.pending()).toEqual([]);
    c.advance(600000);
    expect(runs).toEqual([]);
    s.setHidden(false);
    expect(runs).toEqual([1]);

    // Hidden while waiting: the timer goes; the running attempt is allowed to finish.
    s.finished(1, false);
    c.advance(500);
    s.finished(2, false);
    expect(c.pending()).toEqual([1000]);
    s.setHidden(true);
    expect(c.pending()).toEqual([]);
    expect(s.state).toBe('paused');
    s.setHidden(false);
    expect(runs).toEqual([1, 2, 3]);
    s.finished(3, false);
    expect(c.pending()).toEqual([500]); // started over
  });

  it('an attempt running when the page is hidden finishes; its failure then pauses instead of scheduling', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.setHidden(true);
    expect(s.isCurrent(1)).toBe(true);
    s.finished(1, false);
    expect(s.state).toBe('paused');
    expect(c.pending()).toEqual([]);
    expect(runs).toEqual([1]);
  });

  it('the visible budget: once 120 s of visible retrying is spent, the next failure ends the cycle once', () => {
    const { s, c, runs, exhausted } = setup();
    expect(VISIBLE_BUDGET_MS).toBe(120000);
    s.start({ immediate: true });
    while (s.state !== 'exhausted') {
      s.finished(runs.at(-1), false);
      if (s.state === 'waiting') c.advance(c.pending()[0]);
    }
    expect(c.now()).toBeGreaterThanOrEqual(120000);
    expect(c.now()).toBeLessThan(120000 + 15000);
    expect(exhausted()).toBe(1);
    expect(c.pending()).toEqual([]);
    const count = runs.length;
    c.advance(600000);
    s.wake(); // not after giving up: only restart does that
    expect(runs.length).toBe(count);
    s.restart();
    expect(runs.length).toBe(count + 1);
    expect(s.state).toBe('running');
    s.finished(runs.at(-1), false);
    expect(s.state).toBe('waiting'); // a fresh budget
    expect(c.pending()).toEqual([500]);
  });

  it('hidden time does not spend the budget', () => {
    const { s, c, runs, exhausted } = setup();
    s.start({ immediate: true });
    s.finished(1, false);
    s.setHidden(true);
    c.advance(10 * 60000); // ten minutes in the background
    s.setHidden(false);
    s.finished(runs.at(-1), false);
    expect(exhausted()).toBe(0);
    expect(s.state).toBe('waiting');
  });

  it('wake while waiting tries now with the backoff reset', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.finished(1, false);
    c.advance(500);
    s.finished(2, false);
    expect(c.pending()).toEqual([1000]);
    s.wake();
    expect(runs).toEqual([1, 2, 3]);
    expect(c.pending()).toEqual([]);
    s.finished(3, false);
    expect(c.pending()).toEqual([500]);
  });

  it('wake while hidden (online in a background tab) stays paused', () => {
    const { s, runs } = setup();
    s.start({ immediate: true });
    s.finished(1, false);
    s.setHidden(true);
    s.wake();
    expect(runs).toEqual([1]);
    expect(s.state).toBe('paused');
    s.setHidden(false);
    expect(runs).toEqual([1, 2]);
  });

  it('cancel: no timer, the running token is dead, and nothing runs until start or restart', () => {
    const { s, c, runs } = setup();
    s.start({ immediate: true });
    s.finished(1, false);
    s.cancel();
    expect(c.pending()).toEqual([]);
    c.advance(600000);
    expect(runs).toEqual([1]);
    s.restart();
    expect(runs).toEqual([1, 2]);
    s.cancel();
    expect(s.isCurrent(2)).toBe(false);
    s.finished(2, false);
    expect(c.pending()).toEqual([]);
    s.setHidden(true);
    s.setHidden(false);
    expect(runs).toEqual([1, 2]);
  });

  it('start while an attempt runs: the old attempt no longer counts', () => {
    const { s, runs } = setup();
    s.start({ immediate: true });
    s.start({ immediate: true });
    expect(runs).toEqual([1, 2]);
    expect(s.isCurrent(1)).toBe(false);
    expect(s.isCurrent(2)).toBe(true);
  });
});
