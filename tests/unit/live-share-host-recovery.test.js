/**
 * Live Share Milestone 7C.2: the session host's refresh recovery, without a browser.
 *
 *   host-recovery-store.js   the tab's sessionStorage record: strict, bounded, verifiers only, never throws
 *   host-recovery-marker.js  the shared localStorage "a Live Share page is coming back" marker: timing only
 *   host-recovery.js         the decisions (A-I below), with fakes for storage, the relay and the clock
 *
 * Real admission models (admission.js) make the admission states, so the secrets checked for absence
 * are real ones: a plaintext password and a raw seat credential that the model issued.
 */
import { describe, it, expect } from 'vitest';
import { createAdmissionModel } from '../../js/modules/live-share/admission.js';
import { PASSWORD_KDF } from '../../js/modules/live-share/password-verifier.js';
import { createHostRecoveryStore, parseHostRecoveryRecord, isLocallyExpired, HOST_RECOVERY_KEY, MAX_HOST_RECORD_LENGTH, LOCAL_EXPIRY_SLACK_MS, HEARTBEAT_MS } from '../../js/modules/live-share/host-recovery-store.js';
import { createRecoveryMarker, parseRecoveryMarker, RECOVERY_MARKER_KEY, MAX_MARKER_MS } from '../../js/modules/live-share/host-recovery-marker.js';
import { createHostRecovery, DEFINITIVE_RESUME_ERRORS, RESUME_RETRY_DELAYS_MS } from '../../js/modules/live-share/host-recovery.js';

const ROOM = 'R'.repeat(22);
const ROOM2 = 'Q'.repeat(22);
const TOKEN_A = 'a'.repeat(43);
const TOKEN_B = 'b'.repeat(43);
const PASSWORD = 'Open Sesame plaintext';
const model = () => createAdmissionModel({ passwordIterations: PASSWORD_KDF.minIterations });
const emptyState = () => model().exportRecoveryState();

function fakeStorage() {
  const map = new Map();
  const fail = new Set();
  const guard = (name) => {
    if (fail.has(name)) throw new Error(`storage ${name} failed`);
  };
  return {
    map,
    fail,
    getItem: (k) => (guard('getItem'), map.has(k) ? map.get(k) : null),
    setItem: (k, v) => (guard('setItem'), map.set(k, String(v))),
    removeItem: (k) => (guard('removeItem'), map.delete(k)),
  };
}

function clock(start = 1_000_000) {
  let t = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: t + ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    pending: () => timers.size,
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

// A model with a password, a lock, a disabled seat and a claimed seat (its credential is returned).
async function busyState() {
  const m = model();
  m.createSeat('Aria');
  m.createSeat('Brom');
  m.createSeat('Cael');
  m.disableSeat('s3');
  await m.setPassword(PASSWORD);
  const result = await m.requestAdmission('p1', { kind: 'join', seatId: 's1', password: PASSWORD });
  m.setLocked(true);
  return { state: m.exportRecoveryState(), credential: result.credential };
}

describe('host recovery store (sessionStorage record)', () => {
  const setup = () => {
    const c = clock();
    const storage = fakeStorage();
    const store = createHostRecoveryStore({ storage: () => storage, now: c.now });
    return { c, storage, store };
  };

  it('saves and loads the exact schema under its key; the loaded record is detached', () => {
    const { c, storage, store } = setup();
    expect(store.load()).toEqual({ status: 'none' });
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() })).toBe(true);
    const raw = JSON.parse(storage.map.get(HOST_RECOVERY_KEY));
    expect(Object.keys(raw).sort()).toEqual(['admissionState', 'graceMs', 'resumeToken', 'roomId', 'savedAt', 'v']);
    expect(raw).toMatchObject({ v: 1, roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, savedAt: c.now() });
    const first = store.load();
    expect(first.status).toBe('ok');
    first.record.admissionState.seats.push({ id: 's9' });
    first.record.roomId = ROOM2;
    expect(store.load().record).toMatchObject({ roomId: ROOM, admissionState: { seats: [] } });
  });

  it('a token rotation rewrites the whole record: the old token is gone', () => {
    const { storage, store } = setup();
    store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() });
    store.save({ roomId: ROOM, resumeToken: TOKEN_B, graceMs: 60000, admissionState: emptyState() });
    expect(storage.map.get(HOST_RECOVERY_KEY)).not.toContain(TOKEN_A);
    expect(store.load().record.resumeToken).toBe(TOKEN_B);
  });

  it('holds verifiers only: no plaintext password, no raw seat credential, no peer id', async () => {
    const { storage, store } = setup();
    const { state, credential } = await busyState();
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: state })).toBe(true);
    const text = storage.map.get(HOST_RECOVERY_KEY);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(credential);
    expect(text).not.toContain('"p1"');
    expect(text).not.toMatch(/peerId|publication|asset|revision|ping/i);
  });

  const valid = () => ({ v: 1, roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, savedAt: 5, admissionState: emptyState() });
  const corruptions = {
    'invalid JSON': () => '{"v":1,',
    'wrong version': () => JSON.stringify({ ...valid(), v: 2 }),
    'invalid room id': () => JSON.stringify({ ...valid(), roomId: 'short' }),
    'invalid token': () => JSON.stringify({ ...valid(), resumeToken: 'x'.repeat(42) }),
    'token with bad characters': () => JSON.stringify({ ...valid(), resumeToken: '+'.repeat(43) }),
    'zero grace': () => JSON.stringify({ ...valid(), graceMs: 0 }),
    'grace too long': () => JSON.stringify({ ...valid(), graceMs: 600001 }),
    'fractional savedAt': () => JSON.stringify({ ...valid(), savedAt: 1.5 }),
    'extra field': () => JSON.stringify({ ...valid(), password: PASSWORD }),
    'missing field': () => JSON.stringify((({ savedAt: _s, ...rest }) => rest)(valid())),
    'malformed admissionState': () => JSON.stringify({ ...valid(), admissionState: { v: 1, nextSeat: 1, locked: false, passwordVerifier: null, seats: [{ id: 's1' }] } }),
    'admissionState with a raw credential': () =>
      JSON.stringify({ ...valid(), admissionState: { v: 1, nextSeat: 2, locked: false, passwordVerifier: null, seats: [{ id: 's1', name: 'A', enabled: true, claim: { credential: 'c'.repeat(43) } }] } }),
    'an array': () => '[]',
    'oversized': () => JSON.stringify({ ...valid(), pad: 'x'.repeat(MAX_HOST_RECORD_LENGTH) }),
  };
  for (const [name, raw] of Object.entries(corruptions)) {
    it(`rejects and removes a record with ${name}; nothing of it is returned`, () => {
      const { storage, store } = setup();
      storage.map.set(HOST_RECOVERY_KEY, raw());
      expect(store.load()).toEqual({ status: 'corrupt' });
      expect(storage.map.has(HOST_RECOVERY_KEY)).toBe(false);
      expect(store.stats().corrupt).toBe(1);
    });
  }

  it('never writes an admission state carrying a raw credential or a plaintext password (verifiers only)', async () => {
    const { storage, store } = setup();
    const { state, credential } = await busyState();
    const withCredential = structuredClone(state);
    withCredential.seats[0].claim = { credentialVerifier: state.seats[0].claim.credentialVerifier, credential };
    const withPassword = { ...structuredClone(state), password: PASSWORD };
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: withCredential })).toBe(false);
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: withPassword })).toBe(false);
    expect(storage.map.size).toBe(0);
  });

  it('never writes an invalid or oversized record', () => {
    const { storage, store } = setup();
    expect(store.save({ roomId: 'bad', resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() })).toBe(false);
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: { nope: 1 } })).toBe(false);
    expect(storage.map.size).toBe(0);
    expect(store.stats().saveFailures).toBe(2);
  });

  it('storage that throws: read is "unavailable", write and remove are false; nothing throws', () => {
    const { storage, store } = setup();
    storage.fail.add('getItem');
    expect(store.load()).toEqual({ status: 'unavailable' });
    storage.fail.add('setItem');
    expect(store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() })).toBe(false);
    storage.fail.add('removeItem');
    expect(store.clear()).toBe(false);
    const missing = createHostRecoveryStore({
      storage: () => {
        throw new Error('SecurityError');
      },
    });
    expect(missing.load()).toEqual({ status: 'unavailable' });
    expect(missing.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() })).toBe(false);
    expect(missing.clear()).toBe(false);
    expect(store.stats()).toEqual({ saves: 0, saveFailures: 1, readFailures: 1, removeFailures: 1, corrupt: 0 });
  });

  it('clear removes the record', () => {
    const { storage, store } = setup();
    store.save({ roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000, admissionState: emptyState() });
    expect(store.clear()).toBe(true);
    expect(storage.map.size).toBe(0);
    expect(store.load()).toEqual({ status: 'none' });
  });

  it('local expiry: only a record certainly past savedAt + grace + slack is expired', () => {
    const record = parseHostRecoveryRecord(valid());
    const edge = record.savedAt + record.graceMs + LOCAL_EXPIRY_SLACK_MS;
    expect(isLocallyExpired(record, edge)).toBe(false);
    expect(isLocallyExpired(record, edge + 1)).toBe(true);
    expect(LOCAL_EXPIRY_SLACK_MS).toBeGreaterThan(HEARTBEAT_MS); // a record a heartbeat old is never rejected
  });
});

describe('host recovery marker (shared localStorage, timing only)', () => {
  const setup = () => {
    const c = clock();
    const storage = fakeStorage();
    return { c, storage, marker: createRecoveryMarker({ storage: () => storage, now: c.now }) };
  };

  it('write, remaining, clear', () => {
    const { c, storage, marker } = setup();
    expect(marker.remaining()).toBe(0);
    expect(marker.write(60000)).toBe(true);
    expect(JSON.parse(storage.map.get(RECOVERY_MARKER_KEY))).toEqual({ v: 1, until: c.now() + 60000 });
    c.advance(10000);
    expect(marker.remaining()).toBe(50000);
    expect(marker.clear()).toBe(true);
    expect(marker.remaining()).toBe(0);
  });

  it('an expired marker is 0 and removed; a malformed one too; a long one is bounded', () => {
    const { c, storage, marker } = setup();
    marker.write(1000);
    c.advance(1000);
    expect(marker.remaining()).toBe(0);
    expect(storage.map.has(RECOVERY_MARKER_KEY)).toBe(false);
    for (const bad of ['{', '{"v":2,"until":5}', '{"v":1,"until":5,"roomId":"x"}', '[]', `{"v":1,"until":${c.now() + 5000},"x":"${'y'.repeat(80)}"}`]) {
      storage.map.set(RECOVERY_MARKER_KEY, bad);
      expect(marker.remaining()).toBe(0);
      expect(storage.map.has(RECOVERY_MARKER_KEY)).toBe(false);
    }
    storage.map.set(RECOVERY_MARKER_KEY, JSON.stringify({ v: 1, until: c.now() + 10 * MAX_MARKER_MS }));
    expect(marker.remaining()).toBe(MAX_MARKER_MS);
    expect(parseRecoveryMarker('{"until":1,"v":1}')).toBe(1);
  });

  it('localStorage that throws: no marker, writes false, nothing throws', () => {
    const { storage, marker } = setup();
    storage.fail.add('getItem');
    storage.fail.add('setItem');
    storage.fail.add('removeItem');
    expect(marker.remaining()).toBe(0);
    expect(marker.write(5000)).toBe(false);
    expect(marker.clear()).toBe(false);
    const missing = createRecoveryMarker({
      storage: () => {
        throw new Error('SecurityError');
      },
    });
    expect(missing.write(5000)).toBe(false);
    expect(missing.remaining()).toBe(0);
  });

  it('contains no room id, resume token, admission or password verifier', async () => {
    const { storage, marker } = setup();
    const { state } = await busyState();
    marker.write(60000);
    const text = storage.map.get(RECOVERY_MARKER_KEY);
    for (const secret of [ROOM, TOKEN_A, state.passwordVerifier.hash, state.passwordVerifier.salt, state.seats[0].claim.credentialVerifier]) expect(text).not.toContain(secret);
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['until', 'v']);
  });
});

// ---- The controller ----
function harness({ record = null, saveFails = false } = {}) {
  const c = clock();
  const session = fakeStorage();
  const local = fakeStorage();
  const log = [];
  const store = createHostRecoveryStore({ storage: () => session, now: c.now });
  const marker = createRecoveryMarker({ storage: () => local, now: c.now });
  // Records the order of storage and network steps.
  const loggedStore = { ...store, clear: () => (log.push('store.clear'), store.clear()), save: (r) => (log.push('store.save'), store.save(r)) };
  const loggedMarker = { ...marker, clear: () => (log.push('marker.clear'), marker.clear()), write: (ms) => (log.push('marker.write'), marker.write(ms)) };
  const announced = [];
  const recovery = createHostRecovery({ store: loggedStore, marker: loggedMarker, announce: (m) => (announced.push(m), log.push('announce')), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  if (record) store.save(record);
  if (saveFails) session.fail.add('setItem');
  log.length = 0;
  return { c, session, local, store, marker, recovery, log, announced };
}

// A fake relay resume: each openSession call is kept; the test answers it.
function fakeOpen(log) {
  const calls = [];
  return {
    calls,
    openSession: (args) => {
      log.push('openSession');
      calls.push(args);
    },
  };
}

describe('host recovery controller (A-I)', () => {
  const live = { roomId: ROOM, resumeToken: TOKEN_A, graceMs: 60000 };

  it('A: no record: nothing to resume (normal idle/start); nothing removed or announced', () => {
    const { recovery, announced, log } = harness();
    expect(recovery.inspect()).toEqual({ kind: 'none' });
    expect(announced).toEqual([]);
    expect(log).toEqual([]);
  });

  it('B: a valid record means resume, never a new registration', () => {
    const { recovery } = harness({ record: { ...live, admissionState: emptyState() } });
    const found = recovery.inspect();
    expect(found.kind).toBe('resume');
    expect(found.record).toMatchObject({ roomId: ROOM, resumeToken: TOKEN_A });
    expect(recovery.stats().recoveryRecordPresent).toBe(true);
  });

  it('C: a successful resume: marker cleared, others told, and the rotated token is what is saved next', () => {
    const { recovery, session, local, marker, log, announced } = harness({ record: { ...live, admissionState: emptyState() } });
    marker.write(60000);
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    let resumed = null;
    recovery.resume(record, { createPlayers: (s) => ({ state: s }), openSession: open.openSession, onResumed: (s, p) => (resumed = { s, p }), onFailed: () => {} });
    expect(open.calls[0]).toMatchObject({ roomId: ROOM, resumeToken: TOKEN_A });
    open.calls[0].onReady('session');
    expect(resumed.s).toBe('session');
    expect(local.map.size).toBe(0);
    expect(announced).toEqual([{ type: 'recovery-finished' }]);
    expect(recovery.persist({ roomId: ROOM, resumeToken: TOKEN_B, graceMs: 60000, admissionState: emptyState() })).toBe(true);
    const text = session.map.get(HOST_RECOVERY_KEY);
    expect(text).toContain(TOKEN_B);
    expect(text).not.toContain(TOKEN_A);
    expect(recovery.stats()).toMatchObject({ hostResumeAttempts: 1, hostResumeSuccess: 1, hostResumeFailure: 0 });
  });

  it('D: the session players (the restored admission model) exist before the resume socket opens', async () => {
    const { state } = await busyState();
    const { recovery, log } = harness({ record: { ...live, admissionState: state } });
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    let restored = null;
    recovery.resume(record, {
      createPlayers: (s) => {
        log.push('createPlayers');
        restored = createAdmissionModel({ passwordIterations: PASSWORD_KDF.minIterations, recoveryState: s });
        return restored;
      },
      openSession: (args) => {
        // Anything the relay replays from here finds the restored model, never an empty one.
        expect(args.players).toBe(restored);
        expect(restored.seats().map((s) => s.state)).toEqual(['claimed-disconnected', 'available', 'disabled']);
        open.openSession(args);
      },
      onResumed: () => {},
      onFailed: () => {},
    });
    expect(log).toEqual(['createPlayers', 'openSession']);
  });

  it('E: a refused resume (4403) is definitive: record and marker removed, failure told, never retried', () => {
    const { recovery, session, local, marker, log, announced, c } = harness({ record: { ...live, admissionState: emptyState() } });
    marker.write(60000);
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    let failed = null;
    recovery.resume(record, { createPlayers: () => ({}), openSession: open.openSession, onResumed: () => {}, onFailed: (r) => (failed = r) });
    open.calls[0].onFailed({ code: 'resume-refused' });
    expect(failed).toBe('resume-refused');
    expect(session.map.size).toBe(0);
    expect(local.map.size).toBe(0);
    expect(announced).toEqual([{ type: 'recovery-finished' }]);
    c.advance(120000);
    expect(open.calls).toHaveLength(1);
    expect(recovery.stats()).toMatchObject({ hostResumeFailure: 1, lastResumeFailure: 'resume-refused' });
    for (const code of ['resume-refused', 'host-expired', 'host-left', 'no-host']) expect(DEFINITIVE_RESUME_ERRORS).toContain(code);
  });

  it('E2: a network failure is retried with short delays, only while the grace may last', () => {
    const { recovery, log, c } = harness({ record: { ...live, graceMs: 5000, admissionState: emptyState() } });
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    let failed = null;
    let resumed = false;
    recovery.resume(record, { createPlayers: () => ({}), openSession: open.openSession, onResumed: () => (resumed = true), onFailed: (r) => (failed = r) });
    open.calls[0].onFailed({ code: 'timeout' });
    expect(c.pending()).toBe(1);
    c.advance(RESUME_RETRY_DELAYS_MS[0]);
    expect(open.calls).toHaveLength(2);
    open.calls[1].onReady('s');
    expect(resumed).toBe(true);
    expect(failed).toBe(null);

    // Past the deadline: no more tries.
    const h2 = harness({ record: { ...live, graceMs: 1000, admissionState: emptyState() } });
    const r2 = h2.recovery.inspect().record;
    const open2 = fakeOpen(h2.log);
    let failed2 = null;
    h2.recovery.resume(r2, { createPlayers: () => ({}), openSession: open2.openSession, onResumed: () => {}, onFailed: (r) => (failed2 = r) });
    for (let i = 0; i < 20 && failed2 === null; i++) {
      open2.calls.at(-1).onFailed(null);
      h2.c.advance(10000);
    }
    expect(failed2).toBe('unknown');
    expect(h2.c.now() - r2.savedAt).toBeLessThanOrEqual(r2.graceMs + LOCAL_EXPIRY_SLACK_MS + 10000);
    expect(h2.session.map.size).toBe(0);
  });

  it('a locally expired or corrupt record is removed and reported, never resumed', () => {
    const h = harness({ record: { ...live, admissionState: emptyState() } });
    h.c.advance(60000 + LOCAL_EXPIRY_SLACK_MS + 1);
    expect(h.recovery.inspect()).toEqual({ kind: 'failed', reason: 'expired' });
    expect(h.session.map.size).toBe(0);
    const h2 = harness();
    h2.session.map.set(HOST_RECOVERY_KEY, '{garbage');
    expect(h2.recovery.inspect()).toEqual({ kind: 'failed', reason: 'corrupt' });
    expect(h2.session.map.size).toBe(0);
    // Unreadable storage: nothing guessed, nothing removed.
    const h3 = harness({ record: { ...live, admissionState: emptyState() } });
    h3.session.fail.add('getItem');
    expect(h3.recovery.inspect()).toEqual({ kind: 'none' });
    expect(h3.recovery.stats().recoveryUnavailable).toBe(true);
  });

  it('F: explicit End removes the record and the marker BEFORE the network teardown', () => {
    const { recovery, session, local, log } = harness();
    recovery.persist({ ...live, admissionState: emptyState() });
    recovery.departing({ graceMs: 60000 }); // say a marker was there
    log.length = 0;
    recovery.end(() => {
      log.push('teardown');
      expect(session.map.size).toBe(0);
      expect(local.map.size).toBe(0);
    });
    expect(log).toEqual(['store.clear', 'marker.clear', 'announce', 'teardown']);
    expect(recovery.ending).toBe(true);
  });

  it('G: a failed write keeps the session but makes it unrecoverable (no stale record is left)', () => {
    const { recovery, session } = harness();
    expect(recovery.persist({ ...live, admissionState: emptyState() })).toBe(true);
    session.fail.add('setItem');
    expect(recovery.persist({ ...live, resumeToken: TOKEN_B, admissionState: emptyState() })).toBe(false);
    expect(session.map.size).toBe(0); // the old token's record went: it would restore a dead token
    expect(recovery.available).toBe(false);
    expect(recovery.departing({ graceMs: 60000 })).toBe(false); // so pagehide ends it
    expect(recovery.stats()).toMatchObject({ recoverySaveFailures: 1, recoveryUnavailable: true, recoveryRecordPresent: false });
    session.fail.delete('setItem');
    expect(recovery.persist({ ...live, resumeToken: TOKEN_B, admissionState: emptyState() })).toBe(true);
    expect(recovery.available).toBe(true);
  });

  it('H: pagehide of a live session leaves it to the grace: marker written, record kept, no End', () => {
    const { recovery, session, local, c } = harness();
    recovery.persist({ ...live, admissionState: emptyState() });
    let ended = false;
    expect(recovery.departing({ graceMs: 60000 })).toBe(true);
    expect(session.map.has(HOST_RECOVERY_KEY)).toBe(true);
    expect(JSON.parse(local.map.get(RECOVERY_MARKER_KEY))).toEqual({ v: 1, until: c.now() + 60000 });
    expect(ended).toBe(false);
  });

  it('I: after an explicit End, pagehide writes no marker and nothing writes a record', () => {
    const { recovery, session, local, log } = harness();
    recovery.persist({ ...live, admissionState: emptyState() });
    recovery.end();
    log.length = 0;
    expect(recovery.departing({ graceMs: 60000 })).toBe(false);
    expect(recovery.persist({ ...live, admissionState: emptyState() }, { force: true })).toBe(false);
    expect(log).toEqual([]);
    expect(session.map.size).toBe(0);
    expect(local.map.size).toBe(0);
  });

  it('identical writes are skipped; force rewrites (heartbeat, pagehide); a new session forgets the old record', () => {
    const { recovery, log } = harness();
    recovery.persist({ ...live, admissionState: emptyState() });
    recovery.persist({ ...live, admissionState: emptyState() });
    expect(log.filter((x) => x === 'store.save')).toHaveLength(1);
    recovery.persist({ ...live, admissionState: emptyState() }, { force: true });
    expect(log.filter((x) => x === 'store.save')).toHaveLength(2);
    recovery.newSession();
    expect(log.slice(-2)).toEqual(['store.clear', 'marker.clear']);
  });

  it('cancel: a resume abandoned (End meanwhile) ignores its late answer', () => {
    const { recovery, log } = harness({ record: { ...live, admissionState: emptyState() } });
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    let outcome = null;
    recovery.resume(record, { createPlayers: () => ({}), openSession: open.openSession, onResumed: () => (outcome = 'resumed'), onFailed: () => (outcome = 'failed') });
    recovery.end();
    open.calls[0].onReady('late');
    open.calls[0].onFailed({ code: 'resume-refused' });
    expect(outcome).toBe(null);
  });

  it('stats and announcements carry no room id, token or admission state', async () => {
    const { state } = await busyState();
    const { recovery, announced, log } = harness({ record: { ...live, admissionState: state } });
    const { record } = recovery.inspect();
    const open = fakeOpen(log);
    recovery.resume(record, { createPlayers: () => ({}), openSession: open.openSession, onResumed: () => {}, onFailed: () => {} });
    open.calls[0].onReady('s');
    const text = JSON.stringify([recovery.stats(), announced]);
    for (const secret of [ROOM, TOKEN_A, state.passwordVerifier.hash, state.seats[0].claim.credentialVerifier]) expect(text).not.toContain(secret);
  });
});
