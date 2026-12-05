/**
 * Live Share Milestone 7A.2: the player's seat recovery record.
 *
 * What lets a player who reloads the page, or whose connection drops, take its seat back by itself:
 * the seat id and the seat-session credential the host last returned (protocol-v1 join-result), for
 * one room. Nothing else: never the password, the chosen seat before the host accepted it, or any
 * map state.
 *
 * Where: sessionStorage only. It lives as long as this browser tab, survives a reload and dies with
 * the tab (a browser that restores a closed tab's sessionStorage does so on its own; that is not
 * promised). Never localStorage or IndexedDB: a seat credential is a temporary capability of one
 * session, not a login.
 *
 *   key    dmtoolbox.liveShare.seat.v1:<roomId>
 *   value  {"v":1,"seatId":"s3","credential":"<43 base64url chars>","savedAt":<ms since epoch>}
 *
 * One record at a time: the player page represents one current Live Share session, so saving a record
 * removes every other key under the prefix (and nothing else in sessionStorage).
 *
 * Nothing read back is trusted: a record is used only if it is exactly that shape (the four fields and
 * no others, version 1, a well-formed seat id and credential, a finite savedAt); anything else is
 * removed and treated as no record. Only seatId and credential are ever used. savedAt is informational:
 * the host decides whether a credential is still good, so a record never expires here.
 *
 * Storage can throw (disabled storage, quota, a sandboxed frame). No call ever throws: a failed read
 * is "no record", a failed write or removal returns false and is counted (stats().storageErrors).
 */
import { isValidRoomId } from './room-id.js';
import { isSeatId, isCredential } from './admission.js';

export const SEAT_RECORD_PREFIX = 'dmtoolbox.liveShare.seat.v1:';
export const SEAT_RECORD_VERSION = 1;
// Far above a valid record (~130 characters); anything longer is not parsed.
export const MAX_RECORD_LENGTH = 512;
const FIELDS = ['credential', 'savedAt', 'seatId', 'v'];

export const seatRecordKey = roomId => SEAT_RECORD_PREFIX + roomId;

/** A record as stored, or null if `raw` is not exactly a valid one. */
export function parseSeatRecord(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_RECORD_LENGTH) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== FIELDS.length || keys.some((k, i) => k !== FIELDS[i])) return null;
  if (value.v !== SEAT_RECORD_VERSION || !isSeatId(value.seatId) || !isCredential(value.credential))
    return null;
  if (typeof value.savedAt !== 'number' || !Number.isFinite(value.savedAt) || value.savedAt < 0)
    return null;
  return { seatId: value.seatId, credential: value.credential, savedAt: value.savedAt };
}

const defaultStorage = () => globalThis.sessionStorage; // reading the property itself can throw

/**
 * @param {object} [options]
 * @param {() => Storage} [options.storage]   returns the Storage to use (sessionStorage); may throw
 * @param {() => number} [options.now]
 */
export function createSeatRecoveryStore({ storage = defaultStorage, now = () => Date.now() } = {}) {
  let storageErrors = 0;
  const failed = () => {
    storageErrors += 1;
    return false;
  };
  // Every key under the prefix, read before any change (removing while iterating shifts indices).
  const recordKeys = s => {
    const keys = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (typeof k === 'string' && k.startsWith(SEAT_RECORD_PREFIX)) keys.push(k);
    }
    return keys;
  };

  return {
    /** This room's record ({ seatId, credential, savedAt }), or null. A malformed one is removed. */
    load(roomId) {
      if (!isValidRoomId(roomId)) return null;
      let raw;
      try {
        raw = storage().getItem(seatRecordKey(roomId));
      } catch {
        failed();
        return null;
      }
      if (raw === null) return null;
      const record = parseSeatRecord(raw);
      if (!record) this.clear(roomId);
      return record;
    },

    /** Saves this room's record, removing every other room's. Returns whether it was stored. */
    save(roomId, seatId, credential) {
      if (!isValidRoomId(roomId) || !isSeatId(seatId) || !isCredential(credential)) return false;
      const key = seatRecordKey(roomId);
      try {
        const s = storage();
        for (const k of recordKeys(s)) if (k !== key) s.removeItem(k);
        s.setItem(
          key,
          JSON.stringify({ v: SEAT_RECORD_VERSION, seatId, credential, savedAt: now() })
        );
        return true;
      } catch {
        return failed();
      }
    },

    /** Removes this room's record. Returns whether storage now has none (true if there was none). */
    clear(roomId) {
      if (!isValidRoomId(roomId)) return true;
      try {
        storage().removeItem(seatRecordKey(roomId));
        return true;
      } catch {
        return failed();
      }
    },

    /** Removes every seat record (every room's); nothing else. */
    clearAll() {
      try {
        const s = storage();
        for (const k of recordKeys(s)) s.removeItem(k);
        return true;
      } catch {
        return failed();
      }
    },

    /** Counts only: never a key, a seat id or a credential. */
    stats() {
      return { storageErrors };
    },
  };
}
