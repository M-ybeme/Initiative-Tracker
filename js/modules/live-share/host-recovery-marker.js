/**
 * Live Share Milestone 7C.2: the "a Live Share page is coming back" marker, shared by the tabs of
 * this browser profile.
 *
 * Why: ownership of Live Share is a Web Lock (session-host-lock.js), and the browser hands a released
 * lock to the next tab in its queue. When the owner reloads, a second Live Share tab already waiting
 * in that queue would get the lock first and the reloaded owner would lose its own session. So the
 * owner, as it goes away from a running recoverable session (pagehide), writes this marker first; a
 * tab that gets the lock while a fresh marker exists and has no recovery record of its own gives the
 * lock back at once and waits ("Live Share is recovering in another tab"), until the marker expires or
 * a recovering page announces it finished (BroadcastChannel RECOVERY_CHANNEL, { type:
 * 'recovery-finished' }).
 *
 *   key    dmtoolbox.liveShare.recovering        (localStorage: every tab must see it)
 *   value  {"v":1,"until":<ms since epoch>}
 *
 * Timing only, never a secret: no room id, resume token, verifier or anything else of the session.
 * The secrets stay in the owner tab's own sessionStorage (host-recovery-store.js). Every call fails
 * safe: a storage error is "no marker" when reading and false when writing.
 */
export const RECOVERY_MARKER_KEY = 'dmtoolbox.liveShare.recovering';
export const RECOVERY_MARKER_VERSION = 1;
export const RECOVERY_CHANNEL = 'dmtoolbox.liveShare.hostRecovery';
// A marker can't ask anyone to wait longer than this, whatever it says.
export const MAX_MARKER_MS = 600000;
const MAX_MARKER_LENGTH = 64;

/** The marker's deadline, or null if `raw` is not exactly a valid marker. */
export function parseRecoveryMarker(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_MARKER_LENGTH) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== 'until' || keys[1] !== 'v') return null;
  if (value.v !== RECOVERY_MARKER_VERSION || !Number.isSafeInteger(value.until) || value.until < 0) return null;
  return value.until;
}

const defaultStorage = () => globalThis.localStorage; // reading the property itself can throw

export function createRecoveryMarker({ storage = defaultStorage, now = () => Date.now(), key = RECOVERY_MARKER_KEY } = {}) {
  const stats = { writes: 0, errors: 0 };
  const failed = () => {
    stats.errors += 1;
    return false;
  };
  return {
    /** Marks a recovery expected for `ms` from now (bounded). */
    write(ms) {
      const until = Math.floor(now() + Math.min(Math.max(0, ms), MAX_MARKER_MS));
      try {
        storage().setItem(key, JSON.stringify({ v: RECOVERY_MARKER_VERSION, until }));
        stats.writes += 1;
        return true;
      } catch {
        return failed();
      }
    },
    /** The time left on a valid, unexpired marker (ms), or 0. A malformed or expired one is removed. */
    remaining() {
      let raw;
      try {
        raw = storage().getItem(key);
      } catch {
        failed();
        return 0;
      }
      if (raw === null) return 0;
      const until = parseRecoveryMarker(raw);
      const left = until === null ? 0 : Math.min(until - now(), MAX_MARKER_MS);
      if (left <= 0) this.clear();
      return Math.max(0, left);
    },
    clear() {
      try {
        storage().removeItem(key);
        return true;
      } catch {
        return failed();
      }
    },
    stats: () => ({ ...stats }),
  };
}
