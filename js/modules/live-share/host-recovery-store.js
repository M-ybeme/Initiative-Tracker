/**
 * Live Share Milestone 7C.2: the session host's recovery record.
 *
 * What lets the Live Share page (live-share.html) take its own session back after a same-tab reload:
 * the relay room, the relay's current resume capability (7B) and the admission state (7C.1), as one
 * record, rewritten whole every time any of them changes.
 *
 * Where: sessionStorage only. It lives as long as this browser tab, survives a reload and dies with
 * the tab. Never localStorage or IndexedDB: the resume token is a capability over the room, and the
 * record belongs to this tab alone (a second Live Share tab can't read it, on purpose: ADR §6.13).
 *
 *   key    dmtoolbox.liveShare.hostRecovery.v1
 *   value  {"v":1,"roomId":"…","resumeToken":"<43 base64url>","graceMs":60000,"savedAt":<ms>,
 *           "admissionState":{…7C.1 exportRecoveryState(): verifiers only…}}
 *
 * Never in it: a raw seat credential or the plaintext password (the admission state holds only their
 * verifiers), a peer id, links, sockets, publications, assets, revisions, surface roles, pings,
 * limiter state or diagnostics.
 *
 * Nothing read back is trusted: a record is used only if it is exactly that shape, every field valid
 * and the admission state accepted by the 7C.1 parser (admission.js parseRecoveryState). Anything else
 * is removed and reported as 'corrupt'; nothing of it is used. Storage can throw (disabled, quota,
 * sandboxed): no call here ever throws. A failed read is 'unavailable', a failed write or removal
 * returns false and is counted.
 *
 * Local expiry: savedAt is the last time the record was written: on every change, every
 * HEARTBEAT_MS while the session runs, and once more as the page goes away (pagehide). A record older
 * than savedAt + graceMs + LOCAL_EXPIRY_SLACK_MS can't still be within the relay's grace, so it is not
 * tried. Anything younger is tried: the relay decides.
 */
import { isValidRoomId } from './room-id.js';
import { parseRecoveryState } from './admission.js';

export const HOST_RECOVERY_KEY = 'dmtoolbox.liveShare.hostRecovery.v1';
export const HOST_RECOVERY_VERSION = 1;
// A full table (32 seats, long names, a password) is ~9 KB; anything longer is not parsed.
export const MAX_HOST_RECORD_LENGTH = 32768;
export const MAX_GRACE_MS = 600000;
// How often a running session rewrites its record (refreshing savedAt), so a page that dies without a
// pagehide still leaves a recent one.
export const HEARTBEAT_MS = 15000;
// Covers the heartbeat interval and a little clock movement: never reject a record the relay may
// still honor.
export const LOCAL_EXPIRY_SLACK_MS = HEARTBEAT_MS + 5000;
const RESUME_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const FIELDS = ['admissionState', 'graceMs', 'resumeToken', 'roomId', 'savedAt', 'v'];

export const isResumeToken = (v) => typeof v === 'string' && RESUME_TOKEN.test(v);
const isGraceMs = (v) => Number.isInteger(v) && v > 0 && v <= MAX_GRACE_MS;

/** A detached, validated record, or null if `value` is not exactly a valid one. */
export function parseHostRecoveryRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== FIELDS.length || keys.some((k, i) => k !== FIELDS[i])) return null;
  if (value.v !== HOST_RECOVERY_VERSION) return null;
  if (!isValidRoomId(value.roomId) || !isResumeToken(value.resumeToken) || !isGraceMs(value.graceMs)) return null;
  if (!Number.isSafeInteger(value.savedAt) || value.savedAt < 0) return null;
  const admission = parseRecoveryState(value.admissionState);
  if (!admission.ok) return null;
  return { v: HOST_RECOVERY_VERSION, roomId: value.roomId, resumeToken: value.resumeToken, graceMs: value.graceMs, savedAt: value.savedAt, admissionState: admission.value };
}

/** Whether `record` is certainly past the relay's grace (only then is it not tried). */
export function isLocallyExpired(record, now, slackMs = LOCAL_EXPIRY_SLACK_MS) {
  return now > record.savedAt + record.graceMs + slackMs;
}

const defaultStorage = () => globalThis.sessionStorage; // reading the property itself can throw

/**
 * @param {object} [options]
 * @param {() => Storage} [options.storage]   returns the Storage to use (sessionStorage); may throw
 * @param {() => number} [options.now]
 */
export function createHostRecoveryStore({ storage = defaultStorage, now = () => Date.now(), key = HOST_RECOVERY_KEY } = {}) {
  const stats = { saves: 0, saveFailures: 0, readFailures: 0, removeFailures: 0, corrupt: 0 };

  const remove = () => {
    try {
      storage().removeItem(key);
      return true;
    } catch {
      stats.removeFailures += 1;
      return false;
    }
  };

  return {
    /**
     * { status: 'none' } | { status: 'ok', record } | { status: 'corrupt' } (removed; nothing used) |
     * { status: 'unavailable' } (storage can't be read).
     */
    load() {
      let raw;
      try {
        raw = storage().getItem(key);
      } catch {
        stats.readFailures += 1;
        return { status: 'unavailable' };
      }
      if (raw === null) return { status: 'none' };
      let record = null;
      if (typeof raw === 'string' && raw.length <= MAX_HOST_RECORD_LENGTH) {
        try {
          record = parseHostRecoveryRecord(JSON.parse(raw));
        } catch {
          record = null;
        }
      }
      if (!record) {
        stats.corrupt += 1;
        remove();
        return { status: 'corrupt' };
      }
      return { status: 'ok', record };
    },

    /**
     * Writes the whole record ({ roomId, resumeToken, graceMs, admissionState }; savedAt is now).
     * Returns whether it was stored. An invalid record is never written (false).
     */
    save({ roomId, resumeToken, graceMs, admissionState }) {
      const record = parseHostRecoveryRecord({ v: HOST_RECOVERY_VERSION, roomId, resumeToken, graceMs, savedAt: Math.floor(now()), admissionState });
      if (!record) {
        stats.saveFailures += 1;
        return false;
      }
      const text = JSON.stringify(record);
      if (text.length > MAX_HOST_RECORD_LENGTH) {
        stats.saveFailures += 1;
        return false;
      }
      try {
        storage().setItem(key, text);
        stats.saves += 1;
        return true;
      } catch {
        stats.saveFailures += 1;
        return false;
      }
    },

    /** Removes the record. Returns whether storage now has none. */
    clear: remove,

    /** Counts only: never the room, the token or the admission state. */
    stats: () => ({ ...stats }),
  };
}
