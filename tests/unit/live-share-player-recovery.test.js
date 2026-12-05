/**
 * Live Share Milestone 7A.2: the player's automatic seat recovery (player-recovery.js), with the real
 * store (on a fake sessionStorage) and scheduler, on a manual clock, and fake transports.
 *
 * What it proves:
 *   - the record is written only from an accepted join-result, replaced by each reclaim's rotated
 *     credential, and cleared by every definitive outcome;
 *   - exactly one rejoin-request per attempt, only after that attempt's admission-state, however many
 *     arrive; nothing from a stale attempt is acted on;
 *   - every rejoin refusal and every signaling close is classified by the explicit tables (transient:
 *     keep the record and retry; definitive: clear it and stop); an unknown reason is definitive;
 *   - an attempt that never answers times out and the next one runs;
 *   - terminal() stops everything, even when clearing storage fails;
 *   - the stats never contain a seat id, credential or room id.
 */
import { describe, it, expect } from 'vitest';
import { createPlayerRecovery, ATTEMPT_TIMEOUT_MS, REJOIN_REFUSALS, SIGNALING_CLOSES, classifyRejoinRefusal, classifySignalingClose } from '../../js/modules/live-share/player-recovery.js';
import { createSeatRecoveryStore, seatRecordKey } from '../../js/modules/live-share/seat-recovery-store.js';
import { JOIN_REJECT_REASONS } from '../../js/modules/live-share/protocol-v1.js';

const ROOM = 'R'.repeat(22);
const CRED = 'c'.repeat(43);
const CRED2 = 'd'.repeat(43);
const CRED3 = 'e'.repeat(43);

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
    pending: () => [...timers.values()].map((x) => x.ms).sort((a, b) => a - b),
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

function fakeStorage(fail = []) {
  const map = new Map();
  const guard = (name) => {
    if (fail.includes(name)) throw new Error(`storage ${name} failed`);
  };
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (guard('getItem'), map.has(k) ? map.get(k) : null),
    setItem: (k, v) => (guard('setItem'), map.set(k, String(v))),
    removeItem: (k) => (guard('removeItem'), map.delete(k)),
  };
}

function setup({ record = null, storageFail = [], hidden = false, sendOk = true } = {}) {
  const c = clock();
  const storage = fakeStorage();
  const store = createSeatRecoveryStore({ storage: () => storage, now: c.now });
  if (record) store.save(ROOM, record.seatId, record.credential);
  // Failures injected after the initial record is written.
  const failing = fakeStorage(storageFail);
  for (const [k, v] of storage.map) failing.map.set(k, v);
  const realStore = storageFail.length ? createSeatRecoveryStore({ storage: () => failing, now: c.now }) : store;
  const events = [];
  const opened = [];
  const rejoins = [];
  let closes = 0;
  const r = createPlayerRecovery({
    roomId: ROOM,
    store: realStore,
    openAttempt: (token) => opened.push(token),
    closeAttempt: () => (closes += 1),
    sendRejoin: (token, fields) => (rejoins.push({ token, ...fields }), sendOk),
    onEvent: (event, detail) => events.push(detail ? [event, detail] : [event]),
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    hidden,
    scheduler: { now: c.now, random: () => 0.5 },
  });
  const stored = () => realStore.load(ROOM);
  return { c, r, events, opened, rejoins, closes: () => closes, stored, storage: storageFail.length ? failing : storage, store: realStore };
}
const accepted = (seatId, credential) => ({ type: 'join-result', accepted: true, seat: { id: seatId, name: 'Aria' }, credential });
const refused = (reason) => ({ type: 'join-result', accepted: false, reason });

describe('player recovery: tables (7A.2)', () => {
  it('classifies every protocol join reject reason explicitly; unknown reasons are definitive', () => {
    for (const reason of JOIN_REJECT_REASONS) expect(Object.prototype.hasOwnProperty.call(REJOIN_REFUSALS, reason)).toBe(true);
    expect(REJOIN_REFUSALS).toEqual({
      'invalid-credential': 'restore',
      'malformed-request': 'restore',
      'unknown-seat': 'restore',
      'seat-disabled': 'restore',
      'room-locked': 'restore',
      'bad-password': 'restore',
      'session-ended': 'ended',
      throttled: 'transient',
      'already-admitted': 'transient',
      'seat-unavailable': 'transient',
    });
    expect(classifyRejoinRefusal('something-new')).toBe('restore');
    expect(classifyRejoinRefusal('__proto__')).toBe('restore');
    expect(classifyRejoinRefusal('toString')).toBe('restore');
  });

  it('classifies signaling closes: host-left ended, no-host gone, everything else transient', () => {
    expect(SIGNALING_CLOSES['host-left']).toBe('ended');
    expect(SIGNALING_CLOSES['no-host']).toBe('gone');
    for (const code of ['room-full', 'rate-limited', 'bad-request', 'too-large', 'host-exists', 'timeout', 'socket-error', undefined, 'constructor']) {
      expect(classifySignalingClose(code)).toBe('transient');
    }
  });
});

describe('player recovery (7A.2)', () => {
  it('no record: nothing starts (page start or a lost connection)', () => {
    const { r, opened, events } = setup();
    expect(r.beginFromStorage()).toBe(false);
    expect(r.connectionLost()).toBe(false);
    expect(opened).toEqual([]);
    expect(events).toEqual([]);
    expect(r.mode).toBe('idle');
  });

  it('joined() saves exactly the host answer; a reload reconnects at once and sends one rejoin per attempt', () => {
    const a = setup();
    expect(a.r.joined('s3', CRED)).toBe(true);
    expect(a.stored()).toMatchObject({ seatId: 's3', credential: CRED });

    const { r, opened, rejoins, events, stored } = setup({ record: { seatId: 's3', credential: CRED } });
    expect(r.beginFromStorage()).toBe(true);
    expect(events).toEqual([['reconnecting', { reload: true }]]);
    expect(opened).toEqual([1]);
    // Nothing is sent before the attempt's admission-state.
    expect(rejoins).toEqual([]);
    expect(r.admissionState(1)).toBe(true);
    expect(r.admissionState(1)).toBe(false); // a second room state: no second request
    expect(r.admissionState(1)).toBe(false);
    expect(rejoins).toEqual([{ token: 1, seatId: 's3', credential: CRED }]);
    expect(r.joinResult(1, accepted('s3', CRED2))).toBe('accepted');
    expect(stored()).toMatchObject({ seatId: 's3', credential: CRED2 }); // rotated
    expect(events.at(-1)).toEqual(['recovered', { seat: { id: 's3', name: 'Aria' }, saved: true }]);
    expect(r.mode).toBe('idle');
    expect(r.stats()).toMatchObject({ reconnectAttempts: 1, reconnectSucceeded: 1, automaticRejoinSent: 1 });
  });

  it('a lost connection waits for the first backoff delay; a second loss later reclaims with the rotated credential', () => {
    const { r, c, opened, rejoins } = setup({ record: { seatId: 's3', credential: CRED } });
    expect(r.connectionLost()).toBe(true);
    expect(opened).toEqual([]);
    c.advance(500);
    expect(opened).toEqual([1]);
    r.admissionState(1);
    r.joinResult(1, accepted('s3', CRED2));
    expect(r.connectionLost()).toBe(true);
    c.advance(500);
    r.admissionState(2);
    expect(rejoins.map((x) => x.credential)).toEqual([CRED, CRED2]);
    r.joinResult(2, accepted('s3', CRED3));
    expect(r.stats().reconnectSucceeded).toBe(2);
  });

  it('a normal join result (no rejoin sent by this attempt) is not the recovery answer', () => {
    const { r, stored } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    expect(r.joinResult(1, accepted('s3', CRED2))).toBe('ignore'); // no rejoin was sent on this attempt
    expect(r.joinResult(0, accepted('s3', CRED2))).toBe('ignore');
    expect(stored().credential).toBe(CRED);
  });

  it.each(['throttled', 'already-admitted', 'seat-unavailable'])('transient refusal %s: record kept, the attempt closed, the next one after the backoff', (reason) => {
    const { r, c, opened, closes, stored, events } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    r.admissionState(1);
    expect(r.joinResult(1, refused(reason))).toBe('retry');
    expect(closes()).toBe(1);
    expect(stored().credential).toBe(CRED);
    expect(r.mode).toBe('recovering');
    expect(r.isCurrent(1)).toBe(false);
    expect(opened).toEqual([1]);
    c.advance(500);
    expect(opened).toEqual([1, 2]);
    expect(events.map((e) => e[0])).toEqual(['reconnecting']);
  });

  it.each(['invalid-credential', 'malformed-request', 'unknown-seat', 'seat-disabled', 'room-locked', 'bad-password', 'a-reason-from-the-future'])(
    'definitive refusal %s: record cleared, seat-not-restored, nothing retries',
    (reason) => {
      const { r, c, opened, stored, events } = setup({ record: { seatId: 's3', credential: CRED } });
      r.beginFromStorage();
      r.admissionState(1);
      expect(r.joinResult(1, refused(reason))).toBe('seat-not-restored');
      expect(stored()).toBeNull();
      expect(events.at(-1)).toEqual(['seat-not-restored']);
      expect(r.mode).toBe('idle'); // the page may join normally on this connection
      c.advance(600000);
      expect(opened).toEqual([1]);
      // A normal join afterwards saves the new seat.
      expect(r.joined('s4', CRED2)).toBe(true);
      expect(stored()).toMatchObject({ seatId: 's4', credential: CRED2 });
    }
  );

  it('session-ended refusal: record cleared, ended, terminal', () => {
    const { r, c, opened, stored, events } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    r.admissionState(1);
    expect(r.joinResult(1, refused('session-ended'))).toBe('ended');
    expect(stored()).toBeNull();
    expect(events.at(-1)).toEqual(['ended', { reason: 'ended' }]);
    expect(r.mode).toBe('terminal');
    c.advance(600000);
    expect(opened).toEqual([1]);
    expect(r.joined('s3', CRED2)).toBe(false); // nothing is saved after a definitive end
  });

  it.each([
    ['no-host', 'gone', ['gone', { code: 'no-host' }]],
    ['host-left', 'ended', ['ended', { reason: 'host-left' }]],
  ])('signaling close %s is definitive: record cleared', (code, outcome, event) => {
    const { r, c, opened, stored, events } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    expect(r.attemptFailed(1, { code })).toBe(outcome);
    expect(stored()).toBeNull();
    expect(events.at(-1)).toEqual(event);
    expect(r.mode).toBe('terminal');
    c.advance(600000);
    expect(opened).toEqual([1]);
  });

  it.each(['room-full', 'rate-limited', 'timeout', null])('signaling close %s (or a network failure) is transient', (code) => {
    const { r, c, opened, stored } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    expect(r.attemptFailed(1, { code })).toBe('retry');
    expect(stored().credential).toBe(CRED);
    c.advance(500);
    expect(opened).toEqual([1, 2]);
  });

  it('an attempt that never answers times out: closed, and the next one runs', () => {
    const { r, c, opened, closes } = setup({ record: { seatId: 's3', credential: CRED } });
    expect(ATTEMPT_TIMEOUT_MS).toBe(25000);
    r.beginFromStorage();
    c.advance(ATTEMPT_TIMEOUT_MS - 1);
    expect(closes()).toBe(0);
    c.advance(1);
    expect(closes()).toBe(1);
    expect(r.isCurrent(1)).toBe(false);
    c.advance(500);
    expect(opened).toEqual([1, 2]);
    // The admission stage hangs too: the deadline covers the whole attempt.
    r.admissionState(2);
    c.advance(ATTEMPT_TIMEOUT_MS);
    expect(closes()).toBe(2);
  });

  it('a rejoin that cannot be sent fails the attempt', () => {
    const { r, closes } = setup({ record: { seatId: 's3', credential: CRED }, sendOk: false });
    r.beginFromStorage();
    expect(r.admissionState(1)).toBe(false);
    expect(closes()).toBe(1);
    expect(r.mode).toBe('recovering');
    expect(r.stats().automaticRejoinSent).toBe(0);
  });

  it('a stale attempt changes nothing: no rejoin, no save, no retry', () => {
    const { r, c, rejoins, stored, opened } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    r.attemptFailed(1); // attempt 1 failed; attempt 2 after 500 ms
    c.advance(500);
    expect(opened).toEqual([1, 2]);
    expect(r.admissionState(1)).toBe(false);
    expect(r.joinResult(1, accepted('s3', CRED2))).toBe('ignore');
    expect(r.joinResult(1, refused('invalid-credential'))).toBe('ignore');
    expect(r.attemptFailed(1, { code: 'no-host' })).toBe('ignore');
    expect(r.versionMismatch(1)).toBe(false);
    expect(rejoins).toEqual([]);
    expect(stored().credential).toBe(CRED);
    expect(r.isCurrent(2)).toBe(true);
  });

  it('version mismatch: closed and terminal in this page, but the record is kept for a reload with a matching build', () => {
    const { r, c, closes, stored, events, opened } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    expect(r.versionMismatch(1)).toBe(true);
    expect(closes()).toBe(1);
    expect(stored()).toMatchObject({ seatId: 's3', credential: CRED });
    expect(events.at(-1)).toEqual(['version-mismatch']);
    expect(r.mode).toBe('terminal');
    c.advance(600000);
    r.online();
    expect(opened).toEqual([1]);
    expect(r.connectionLost()).toBe(false);
  });

  it('terminal() (Leave, removed, ended) clears the record and stops a running cycle', () => {
    const { r, c, opened, stored } = setup({ record: { seatId: 's3', credential: CRED } });
    r.connectionLost();
    expect(r.terminal()).toBe(true);
    expect(stored()).toBeNull();
    c.advance(600000);
    expect(opened).toEqual([]);
    expect(r.connectionLost()).toBe(false);
    expect(r.beginFromStorage()).toBe(false);
    expect(r.retry()).toBe(false);
    expect(r.joined('s3', CRED2)).toBe(false);
  });

  it('terminal() when storage cannot remove the record: still nothing in this page reconnects', () => {
    const { r, c, opened, storage } = setup({ record: { seatId: 's3', credential: CRED }, storageFail: ['removeItem'] });
    expect(r.terminal()).toBe(false); // reported
    expect(storage.map.get(seatRecordKey(ROOM))).toBeTruthy(); // still stored
    expect(r.connectionLost()).toBe(false);
    expect(r.beginFromStorage()).toBe(false);
    c.advance(600000);
    expect(opened).toEqual([]);
    expect(r.stats().storageErrors).toBe(1);
  });

  it('a rotated credential that cannot be saved still recovers, and says so (saved: false)', () => {
    const { r, events, store } = setup({ record: { seatId: 's3', credential: CRED }, storageFail: ['setItem'] });
    r.beginFromStorage();
    r.admissionState(1);
    expect(r.joinResult(1, accepted('s3', CRED2))).toBe('accepted');
    expect(events.at(-1)).toEqual(['recovered', { seat: { id: 's3', name: 'Aria' }, saved: false }]);
    expect(r.stats().saveFailed).toBe(1);
    expect(store.load(ROOM).credential).toBe(CRED); // the stale one: a later reload gets invalid-credential and stops
  });

  it('budget exhausted: failed, the record kept; Try again starts a fresh cycle at once; online after giving up does too', () => {
    const { r, c, opened, events, stored } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    while (!events.some((e) => e[0] === 'failed')) {
      r.attemptFailed(opened.at(-1));
      c.advance(15000 * 1.2);
    }
    expect(stored().credential).toBe(CRED);
    expect(r.mode).toBe('recovering');
    const n = opened.length;
    c.advance(600000);
    expect(opened.length).toBe(n);
    expect(r.retry()).toBe(true);
    expect(events.at(-1)).toEqual(['reconnecting', { reload: false }]);
    expect(opened.length).toBe(n + 1);
    expect(r.stats().reconnectFailed).toBe(1);

    // Exhaust again, then come back online.
    while (events.filter((e) => e[0] === 'failed').length < 2) {
      r.attemptFailed(opened.at(-1));
      c.advance(15000 * 1.2);
    }
    const m = opened.length;
    r.online();
    expect(opened.length).toBe(m + 1);
  });

  it('online while waiting tries at once; online while an attempt runs starts no second one', () => {
    const { r, c, opened } = setup({ record: { seatId: 's3', credential: CRED } });
    r.connectionLost();
    r.online();
    expect(opened).toEqual([1]);
    r.online();
    expect(opened).toEqual([1]);
    r.attemptFailed(1);
    c.advance(100);
    r.online();
    expect(opened).toEqual([1, 2]);
  });

  it('hidden: no attempt while the page is hidden; shown again, one at once', () => {
    const { r, c, opened } = setup({ record: { seatId: 's3', credential: CRED }, hidden: true });
    r.beginFromStorage();
    c.advance(600000);
    r.online();
    expect(opened).toEqual([]);
    r.setHidden(false);
    expect(opened).toEqual([1]);
  });

  it('Try again uses the cycle record it already holds (storage is not re-read while it has one)', () => {
    const { r, c, opened, events, storage } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    while (!events.some((e) => e[0] === 'failed')) {
      r.attemptFailed(opened.at(-1));
      c.advance(18000);
    }
    // The cycle keeps its own copy of the record; only a definitive outcome drops it.
    storage.map.clear();
    expect(r.retry()).toBe(true);
  });

  it('the stats never contain a seat id, credential or room id', () => {
    const { r } = setup({ record: { seatId: 's3', credential: CRED } });
    r.beginFromStorage();
    r.admissionState(1);
    const text = JSON.stringify(r.stats());
    for (const secret of [CRED, '"s3"', ROOM]) expect(text).not.toContain(secret);
    expect(r.stats()).toMatchObject({ mode: 'recovering', recoveryRecordPresent: true, storageErrors: 0 });
  });
});

// Milestone 7C.2: the DM's page went away and the relay keeps the room for its grace (host-away).
describe('player recovery: host away (7C.2)', () => {
  const joinedPlayer = () => {
    const h = setup({ record: { seatId: 's3', credential: CRED } });
    return h;
  };

  it('4408 host-expired is definitive (expired), never transient', () => {
    expect(SIGNALING_CLOSES['host-expired']).toBe('expired');
    expect(classifySignalingClose('host-expired')).toBe('expired');
  });

  it('host-away while joined: no retry loop, no attempt, the record kept; the relay connection waits', () => {
    const { r, opened, events, stored, c } = joinedPlayer();
    expect(r.hostAway()).toBe(true);
    expect(r.mode).toBe('host-away');
    expect(events).toEqual([['host-away', { seat: true }]]);
    // A lost data channel meanwhile starts nothing either.
    expect(r.connectionLost()).toBe(true);
    c.advance(300000);
    expect(opened).toEqual([]);
    expect(stored()).toMatchObject({ seatId: 's3', credential: CRED });
    expect(r.stats()).toMatchObject({ mode: 'host-away', hostAway: 1, reconnectAttempts: 0, recoveryRecordPresent: true });
  });

  it('host-away cancels a running reconnect cycle: its attempt is dead, nothing retries', () => {
    const { r, opened, rejoins, c } = joinedPlayer();
    r.connectionLost();
    c.advance(1000);
    expect(opened).toEqual([1]);
    r.hostAway();
    expect(r.isCurrent(1)).toBe(false);
    expect(r.admissionState(1)).toBe(false);
    expect(r.attemptFailed(1)).toBe('ignore');
    c.advance(300000);
    expect(opened).toEqual([1]);
    expect(rejoins).toEqual([]);
  });

  it('the host returns: one attempt at once (even hidden) on the kept connection, then the usual rejoin and rotation', () => {
    const { r, opened, rejoins, events, stored, c } = setup({ record: { seatId: 's3', credential: CRED }, hidden: true });
    r.hostAway();
    expect(r.hostReturned()).toBe(true);
    expect(opened).toEqual([1]);
    expect(events.at(-1)).toEqual(['reconnecting', { reload: true }]);
    expect(r.admissionState(1)).toBe(true);
    expect(rejoins).toEqual([{ token: 1, seatId: 's3', credential: CRED }]);
    expect(r.joinResult(1, accepted('s3', CRED2))).toBe('accepted');
    expect(stored()).toMatchObject({ seatId: 's3', credential: CRED2 });
    expect(r.mode).toBe('idle');
    expect(r.stats()).toMatchObject({ hostReturned: 1, reconnectSucceeded: 1 });
    c.advance(300000);
    expect(opened).toEqual([1]);
  });

  it('a player without a seat (still joining) waits too; the host returning leaves it to join normally', () => {
    const { r, opened, events } = setup();
    expect(r.hostAway()).toBe(true);
    expect(events).toEqual([['host-away', { seat: false }]]);
    expect(r.hostReturned()).toBe(false);
    expect(r.mode).toBe('idle');
    expect(opened).toEqual([]);
  });

  it('the kept connection closes with 4408: record cleared, terminal, "expired"; nothing retries', () => {
    const { r, opened, events, stored, c } = joinedPlayer();
    r.hostAway();
    expect(r.signalingClosed('host-expired')).toBe('expired');
    expect(events.at(-1)).toEqual(['expired']);
    expect(stored()).toBe(null);
    expect(r.mode).toBe('terminal');
    c.advance(300000);
    expect(opened).toEqual([]);
    expect(r.hostAway()).toBe(false);
  });

  it('the kept connection is lost for a network reason: the ordinary reconnect cycle takes over', () => {
    const { r, opened, events, c } = joinedPlayer();
    r.hostAway();
    expect(r.signalingClosed(null)).toBe('retry');
    expect(events.at(-1)).toEqual(['reconnecting', { reload: false }]);
    c.advance(1000);
    expect(opened).toEqual([1]);
    // The new connection finds the host still away: waiting again, no loop.
    r.hostAway();
    c.advance(300000);
    expect(opened).toEqual([1]);
    const none = setup();
    none.r.hostAway();
    expect(none.r.signalingClosed(null)).toBe('none');
  });

  it('an attempt closed by 4408 (a reconnect that met the expiry) is definitive too', () => {
    const { r, opened, events, stored, c } = joinedPlayer();
    r.connectionLost();
    c.advance(1000);
    expect(r.attemptFailed(opened[0], { code: 'host-expired' })).toBe('expired');
    expect(events.at(-1)).toEqual(['expired']);
    expect(stored()).toBe(null);
  });

  it('signalingClosed is ignored unless the host is away; Leave while away is terminal', () => {
    const { r, stored } = joinedPlayer();
    expect(r.signalingClosed('host-expired')).toBe('ignore');
    r.hostAway();
    r.terminal();
    expect(stored()).toBe(null);
    expect(r.hostReturned()).toBe(false);
  });
});
