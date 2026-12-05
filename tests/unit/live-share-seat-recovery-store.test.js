/**
 * Live Share Milestone 7A.2: the player's seat recovery record (seat-recovery-store.js).
 *
 * What it proves: only an exact, valid record is ever returned (anything else is removed); one record
 * at a time, and saving touches no key outside the prefix; storage that throws never makes a call throw
 * (failures are counted); the stats never contain a key, seat id or credential.
 */
import { describe, it, expect } from 'vitest';
import { createSeatRecoveryStore, parseSeatRecord, seatRecordKey, SEAT_RECORD_PREFIX, MAX_RECORD_LENGTH } from '../../js/modules/live-share/seat-recovery-store.js';

const ROOM = 'R'.repeat(22);
const OTHER_ROOM = 'Q'.repeat(22);
const CRED = 'c'.repeat(43);
const CRED2 = 'd'.repeat(43);

// A Storage-shaped Map. `fail` names the methods that throw.
function fakeStorage(initial = {}, fail = []) {
  const map = new Map(Object.entries(initial));
  const guard = (name) => {
    if (fail.includes(name)) throw new Error(`storage ${name} failed`);
  };
  return {
    map,
    get length() {
      return map.size;
    },
    key(i) {
      guard('key');
      return [...map.keys()][i] ?? null;
    },
    getItem(k) {
      guard('getItem');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      guard('setItem');
      map.set(k, String(v));
    },
    removeItem(k) {
      guard('removeItem');
      map.delete(k);
    },
  };
}
const storeOn = (s, now = () => 1000) => createSeatRecoveryStore({ storage: () => s, now });
const valid = (extra = {}) => JSON.stringify({ v: 1, seatId: 's3', credential: CRED, savedAt: 5, ...extra });

describe('seat recovery store (7A.2)', () => {
  it('saves and loads this room record under the versioned key, with exactly its four fields', () => {
    const s = fakeStorage();
    const store = storeOn(s);
    expect(store.save(ROOM, 's3', CRED)).toBe(true);
    expect([...s.map.keys()]).toEqual([`dmtoolbox.liveShare.seat.v1:${ROOM}`]);
    expect(seatRecordKey(ROOM)).toBe(SEAT_RECORD_PREFIX + ROOM);
    expect(JSON.parse(s.map.get(seatRecordKey(ROOM)))).toEqual({ v: 1, seatId: 's3', credential: CRED, savedAt: 1000 });
    expect(store.load(ROOM)).toEqual({ seatId: 's3', credential: CRED, savedAt: 1000 });
    expect(store.load(OTHER_ROOM)).toBeNull();
  });

  it('a new save replaces the credential (rotation) and removes every other room record, but nothing else', () => {
    const s = fakeStorage({ [seatRecordKey(OTHER_ROOM)]: valid(), unrelated: 'keep', 'dmtoolbox.other': 'keep' });
    const store = storeOn(s);
    expect(store.save(ROOM, 's3', CRED)).toBe(true);
    expect(store.save(ROOM, 's3', CRED2)).toBe(true);
    expect(store.load(ROOM).credential).toBe(CRED2);
    expect([...s.map.keys()].sort()).toEqual(['dmtoolbox.other', seatRecordKey(ROOM), 'unrelated'].sort());
  });

  it('refuses to save anything that is not a valid room id, seat id and credential', () => {
    const s = fakeStorage();
    const store = storeOn(s);
    expect(store.save('short', 's3', CRED)).toBe(false);
    expect(store.save(ROOM, 'x3', CRED)).toBe(false);
    expect(store.save(ROOM, 's3', 'too-short')).toBe(false);
    expect(store.save(ROOM, 's3', `${CRED}!`)).toBe(false);
    expect(s.map.size).toBe(0);
    expect(store.load('short')).toBeNull();
    expect(store.clear('short')).toBe(true);
  });

  it.each([
    ['not JSON', '{nope'],
    ['an array', '[1,2]'],
    ['null', 'null'],
    ['a string', '"s3"'],
    ['an extra field', valid({ password: 'pw' })],
    ['a missing field', JSON.stringify({ v: 1, seatId: 's3', credential: CRED })],
    ['another version', valid({ v: 2 })],
    ['a malformed seat id', valid({ seatId: 's0' })],
    ['a malformed credential', valid({ credential: 'c'.repeat(42) })],
    ['a string savedAt', valid({ savedAt: '5' })],
    ['a negative savedAt', valid({ savedAt: -1 })],
    ['an over-long value', valid().padEnd(MAX_RECORD_LENGTH + 1, ' ')],
  ])('a stored value that is %s is no record, and is removed', (_, raw) => {
    const s = fakeStorage({ [seatRecordKey(ROOM)]: raw, unrelated: 'keep' });
    expect(storeOn(s).load(ROOM)).toBeNull();
    expect([...s.map.keys()]).toEqual(['unrelated']);
  });

  it('parses a non-finite savedAt as no record', () => {
    expect(parseSeatRecord(valid().replace('"savedAt":5', '"savedAt":1e999'))).toBeNull();
    expect(parseSeatRecord(42)).toBeNull();
    expect(parseSeatRecord(valid())).toEqual({ seatId: 's3', credential: CRED, savedAt: 5 });
  });

  it('clear removes this room only; clearAll removes every seat record and nothing else', () => {
    const s = fakeStorage({ [seatRecordKey(ROOM)]: valid(), [seatRecordKey(OTHER_ROOM)]: valid(), unrelated: 'keep' });
    const store = storeOn(s);
    expect(store.clear(ROOM)).toBe(true);
    expect([...s.map.keys()].sort()).toEqual([seatRecordKey(OTHER_ROOM), 'unrelated'].sort());
    expect(store.clear(ROOM)).toBe(true); // none: still "storage has none"
    expect(store.clearAll()).toBe(true);
    expect([...s.map.keys()]).toEqual(['unrelated']);
  });

  it('never throws when storage does: a failed read is no record, a failed write or removal is false and counted', () => {
    const unavailable = createSeatRecoveryStore({
      storage: () => {
        throw new Error('SecurityError');
      },
    });
    expect(unavailable.load(ROOM)).toBeNull();
    expect(unavailable.save(ROOM, 's3', CRED)).toBe(false);
    expect(unavailable.clear(ROOM)).toBe(false);
    expect(unavailable.clearAll()).toBe(false);
    expect(unavailable.stats()).toEqual({ storageErrors: 4 });

    const quota = storeOn(fakeStorage({}, ['setItem']));
    expect(quota.save(ROOM, 's3', CRED)).toBe(false);
    expect(quota.stats().storageErrors).toBe(1);

    const stuck = storeOn(fakeStorage({ [seatRecordKey(ROOM)]: valid() }, ['removeItem']));
    expect(stuck.clear(ROOM)).toBe(false);
    expect(stuck.load(ROOM)).not.toBeNull(); // still there: the caller must not rely on it being gone
  });

  it('a malformed record whose removal fails is still no record', () => {
    const s = fakeStorage({ [seatRecordKey(ROOM)]: '{nope' }, ['removeItem']);
    const store = storeOn(s);
    expect(store.load(ROOM)).toBeNull();
    expect(store.stats().storageErrors).toBe(1);
  });

  it('the stats never contain a key, seat id or credential', () => {
    const store = storeOn(fakeStorage());
    store.save(ROOM, 's3', CRED);
    const text = JSON.stringify(store.stats());
    for (const secret of [ROOM, 's3', CRED, SEAT_RECORD_PREFIX]) expect(text).not.toContain(secret);
  });
});
