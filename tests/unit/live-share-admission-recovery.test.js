/**
 * Live Share Milestone 7C.1: admission export/restore (admission.js exportRecoveryState, parseRecoveryState,
 * createAdmissionModel({ recoveryState })). A host recovery record holds verifiers only, never a raw
 * credential, the plaintext password or a peer id; every restored claim is claimed-disconnected.
 * No storage here: 7C.2 decides when and where the record is kept.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { createAdmissionModel, parseRecoveryState, RECOVERY_STATE_VERSION, MAX_SEATS, MAX_SEAT_NAME } from '../../js/modules/live-share/admission.js';
import { PASSWORD_KDF } from '../../js/modules/live-share/password-verifier.js';

const ITERATIONS = PASSWORD_KDF.minIterations;
const join = (seatId, password) => ({ kind: 'join', seatId, ...(password !== undefined ? { password } : {}) });
const rejoin = (seatId, credential) => ({ kind: 'rejoin', seatId, credential });
const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const model = (options = {}) => createAdmissionModel({ passwordIterations: ITERATIONS, ...options });
// What a real 7C.2 record goes through: a JSON round trip.
const roundTrip = (m) => JSON.parse(JSON.stringify(m.exportRecoveryState()));
const restore = (m) => model({ recoveryState: roundTrip(m) });
const states = (m) => m.seats().map((s) => [s.id, s.name, s.state, s.peerId]);

describe('admission recovery export (A-K)', () => {
  it('A: an empty model exports an empty record and restores to an empty model', () => {
    const m = model();
    expect(m.exportRecoveryState()).toEqual({ v: RECOVERY_STATE_VERSION, nextSeat: 1, locked: false, passwordVerifier: null, seats: [] });
    const r = restore(m);
    expect(r.seats()).toEqual([]);
    expect(r.admissionState()).toEqual({ locked: false, passwordRequired: false, seats: [] });
    expect(r.createSeat('First')).toBe('s1');
  });

  it('B: seats, their names and the next seat number restore exactly; no old id is reissued', () => {
    const m = model();
    for (const name of ['Aria', 'Brom', 'Cael']) m.createSeat(name);
    m.renameSeat('s2', 'Bromwell');
    expect(m.exportRecoveryState().nextSeat).toBe(4);
    const r = restore(m);
    expect(r.seats().map((s) => [s.id, s.name])).toEqual([
      ['s1', 'Aria'],
      ['s2', 'Bromwell'],
      ['s3', 'Cael'],
    ]);
    expect(r.createSeat('Dara')).toBe('s4');
    // A counter past the highest seat (seats that once existed) is kept as it is, not recomputed.
    const gap = model({ recoveryState: { v: 1, nextSeat: 9, locked: false, passwordVerifier: null, seats: [{ id: 's2', name: 'Two', enabled: true, claim: null }] } });
    expect(gap.createSeat('Next')).toBe('s9');
  });

  it('C: enabled and disabled seats restore as they were; a disabled seat stays unavailable', async () => {
    const m = model();
    m.createSeat('On');
    m.createSeat('Off');
    m.disableSeat('s2');
    const r = restore(m);
    expect(states(r)).toEqual([
      ['s1', 'On', 'available', null],
      ['s2', 'Off', 'disabled', null],
    ]);
    expect((await r.requestAdmission('p1', join('s2'))).reason).toBe('seat-disabled');
    expect((await r.requestAdmission('p1', join('s1'))).ok).toBe(true);
    r.enableSeat('s2');
    expect((await r.requestAdmission('p2', join('s2'))).ok).toBe(true);
  });

  it('D: unclaimed seats stay open to new players; claimed seats stay reserved', async () => {
    const m = model();
    m.createSeat('Free');
    m.createSeat('Taken');
    await m.requestAdmission('p1', join('s2'));
    const r = restore(m);
    expect(r.exportRecoveryState().seats.map((s) => s.claim !== null)).toEqual([false, true]);
    expect((await r.requestAdmission('p9', join('s2'))).reason).toBe('seat-unavailable');
    expect((await r.requestAdmission('p9', join('s1'))).ok).toBe(true);
  });

  it('E: the lock restores; it refuses new joins only, never a valid credential reclaim', async () => {
    const m = model();
    m.createSeat('A');
    m.createSeat('B');
    const { credential } = await m.requestAdmission('p1', join('s1'));
    m.setLocked(true);
    const r = restore(m);
    expect(r.admissionState().locked).toBe(true);
    expect((await r.requestAdmission('p2', join('s2'))).reason).toBe('room-locked');
    expect((await r.requestAdmission('p3', rejoin('s1', credential))).ok).toBe(true);
    r.setLocked(false);
    expect((await r.requestAdmission('p2', join('s2'))).ok).toBe(true);
  });

  it('F: the password verifier restores: the same exact password admits, a wrong or differently-cased one does not', async () => {
    const m = model();
    m.createSeat('A');
    m.createSeat('B');
    await m.setPassword('Open Sesame');
    const before = m.exportRecoveryState().passwordVerifier;
    const r = restore(m);
    expect(r.exportRecoveryState().passwordVerifier).toEqual(before); // carried, not re-derived
    expect(r.admissionState().passwordRequired).toBe(true);
    for (const wrong of ['open sesame', 'Open Sesame ', 'OpenSesame', undefined]) expect((await r.requestAdmission('p1', join('s1', wrong))).reason).toBe('bad-password');
    expect((await r.requestAdmission('p2', join('s1', 'Open Sesame'))).ok).toBe(true);
    // Change and remove keep working on a restored model.
    await r.setPassword('new one');
    expect((await r.requestAdmission('p3', join('s2', 'Open Sesame'))).reason).toBe('bad-password');
    await r.setPassword(null);
    expect((await r.requestAdmission('p4', join('s2'))).ok).toBe(true);
  });

  it('G: a claim exports its credential verifier, SHA-256 of the credential, and nothing else', async () => {
    const m = model();
    m.createSeat('A');
    const { credential } = await m.requestAdmission('p1', join('s1'));
    expect(m.exportRecoveryState().seats[0].claim).toEqual({ credentialVerifier: sha256Hex(credential) });
  });

  it('H: every restored claim is claimed-disconnected, whether its player was connected or not', async () => {
    const m = model();
    for (const n of ['A', 'B', 'C']) m.createSeat(n);
    await m.requestAdmission('p1', join('s1')); // connected
    await m.requestAdmission('p2', join('s2'));
    m.peerDisconnected('p2'); // already disconnected
    const r = restore(m);
    expect(states(r)).toEqual([
      ['s1', 'A', 'claimed-disconnected', null],
      ['s2', 'B', 'claimed-disconnected', null],
      ['s3', 'C', 'available', null],
    ]);
    expect(r.diagnostics()).toMatchObject({ admitted: 0, seats: { available: 1, claimed: 0, 'claimed-disconnected': 2, disabled: 0 } });
    expect(r.admittedSeat('p1')).toBeNull(); // the old transport id means nothing after a restore
    r.peerDisconnected('p1'); // and its late close changes nothing
    expect(states(r)[0]).toEqual(['s1', 'A', 'claimed-disconnected', null]);
    expect(r.admissionState().seats.map((s) => s.available)).toEqual([false, false, true]);
  });

  it('I: a malformed record is refused whole, with a fixed error; nothing is partly applied', async () => {
    const m = model();
    m.createSeat('A');
    m.createSeat('B');
    await m.setPassword('pw');
    await m.requestAdmission('p1', join('s1', 'pw'));
    const good = roundTrip(m);
    expect(parseRecoveryState(good)).toEqual({ ok: true, value: good });
    const seat0 = good.seats[0];
    const seatN = (i) => ({ id: `s${i + 1}`, name: `S${i}`, enabled: true, claim: null });
    const bad = {
      'not an object': null,
      array: [],
      'extra field': { ...good, peers: [] },
      'missing field': { v: 1, nextSeat: 3, locked: false, seats: [] },
      'unknown version': { ...good, v: 2 },
      'version as text': { ...good, v: '1' },
      'nextSeat zero': { ...good, nextSeat: 0 },
      'nextSeat fraction': { ...good, nextSeat: 3.5 },
      'nextSeat too big': { ...good, nextSeat: 1000001 },
      'nextSeat not past a seat': { ...good, nextSeat: 2 },
      'lock not boolean': { ...good, locked: 'false' },
      'bad password verifier': { ...good, passwordVerifier: { ...good.passwordVerifier, iterations: 1 } },
      'password verifier extra key': { ...good, passwordVerifier: { ...good.passwordVerifier, plaintext: 'pw' } },
      'short salt': { ...good, passwordVerifier: { ...good.passwordVerifier, salt: 'AAAA' } },
      'seats not array': { ...good, seats: {} },
      'too many seats': { ...good, nextSeat: MAX_SEATS + 2, seats: Array.from({ length: MAX_SEATS + 1 }, (_, i) => seatN(i)) },
      'seat extra field': { ...good, seats: [{ ...seat0, peerId: 'p1' }, good.seats[1]] },
      'seat id malformed': { ...good, seats: [{ ...seat0, id: 'x1' }, good.seats[1]] },
      'seat id zero': { ...good, seats: [{ ...seat0, id: 's0' }, good.seats[1]] },
      'duplicate seat id': { ...good, seats: [seat0, { ...good.seats[1], id: 's1' }] },
      'seat name empty': { ...good, seats: [{ ...seat0, name: '' }, good.seats[1]] },
      'seat name oversized': { ...good, seats: [{ ...seat0, name: 'x'.repeat(MAX_SEAT_NAME + 1) }, good.seats[1]] },
      'enabled not boolean': { ...good, seats: [{ ...seat0, enabled: 1 }, good.seats[1]] },
      'claim extra field': { ...good, seats: [{ ...seat0, claim: { ...seat0.claim, connected: true } }, good.seats[1]] },
      'claim raw credential': { ...good, seats: [{ ...seat0, claim: { credential: 'A'.repeat(43) } }, good.seats[1]] },
      'verifier uppercase': { ...good, seats: [{ ...seat0, claim: { credentialVerifier: seat0.claim.credentialVerifier.toUpperCase() } }, good.seats[1]] },
      'verifier short': { ...good, seats: [{ ...seat0, claim: { credentialVerifier: 'a'.repeat(63) } }, good.seats[1]] },
      'verifier oversized': { ...good, seats: [{ ...seat0, claim: { credentialVerifier: 'a'.repeat(100000) } }, good.seats[1]] },
      'claimed but disabled': { ...good, seats: [{ ...seat0, enabled: false }, good.seats[1]] },
    };
    for (const [label, state] of Object.entries(bad)) {
      const parsed = parseRecoveryState(state);
      expect(parsed.ok, label).toBe(false);
      expect(typeof parsed.error, label).toBe('string');
      expect(() => model({ recoveryState: state }), label).toThrow(/^invalid recovery state: /);
    }
    // The error never echoes the record's contents.
    expect(parseRecoveryState({ ...good, seats: [{ ...seat0, name: 'SECRET-NAME'.repeat(10) }] }).error).not.toContain('SECRET');
  });

  it('J: the exported record is plain, detached data: changing it changes nothing live', async () => {
    const m = model();
    m.createSeat('A');
    await m.setPassword('pw');
    await m.requestAdmission('p1', join('s1', 'pw'));
    const exported = m.exportRecoveryState();
    expect(structuredClone(exported)).toEqual(exported);
    expect(JSON.parse(JSON.stringify(exported))).toEqual(exported);
    const snapshot = JSON.stringify(exported);
    exported.nextSeat = 99;
    exported.locked = true;
    exported.passwordVerifier.hash = 'x';
    exported.seats[0].name = 'Mutated';
    exported.seats[0].claim.credentialVerifier = 'f'.repeat(64);
    exported.seats.push({ id: 's2', name: 'Extra', enabled: true, claim: null });
    expect(JSON.stringify(m.exportRecoveryState())).toBe(snapshot);
    expect(m.seats().map((s) => s.name)).toEqual(['A']);
    // And a restored model is detached from the record it was restored from.
    const record = roundTrip(m);
    const r = model({ recoveryState: record });
    record.seats[0].name = 'Changed later';
    record.locked = true;
    expect(r.seats()[0].name).toBe('A');
    expect(r.admissionState().locked).toBe(false);
  });

  it('K: no raw credential, plaintext password or peer id is in the record, before or after a restore', async () => {
    const PASSWORD = 'Sw0rdfish-Pa55';
    const m = model();
    m.createSeat('A');
    m.createSeat('B');
    await m.setPassword(PASSWORD);
    const a = await m.requestAdmission('peer-alpha', join('s1', PASSWORD));
    const b = await m.requestAdmission('peer-bravo', join('s2', PASSWORD));
    const texts = [JSON.stringify(m.exportRecoveryState())];
    const r = restore(m);
    const back = await r.requestAdmission('peer-charlie', rejoin('s1', a.credential));
    texts.push(JSON.stringify(r.exportRecoveryState()), JSON.stringify(r.diagnostics()), JSON.stringify(r.seats().map(({ id, name, state }) => ({ id, name, state }))));
    for (const text of texts) {
      for (const secret of [a.credential, b.credential, back.credential, PASSWORD, 'peer-alpha', 'peer-bravo', 'peer-charlie']) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/"(peerId|connected|credential|password)"/);
    }
    expect(Object.keys(m.exportRecoveryState()).sort()).toEqual(['locked', 'nextSeat', 'passwordVerifier', 'seats', 'v']);
  });

  it('an ended session exports nothing', () => {
    const m = model();
    m.createSeat('A');
    m.endSession();
    expect(m.exportRecoveryState()).toBeNull();
  });
});

describe('the central 7C.1 proof: a credential reclaims after a restore, and rotates', () => {
  it('join A -> export -> restore -> reclaim with A -> B; A is dead; takeover with B -> C; a stale detach does nothing', async () => {
    const m = model();
    m.createSeat('Aria');
    m.createSeat('Brom');
    const A = (await m.requestAdmission('p0', join('s1'))).credential;
    const record = roundTrip(m);
    expect(JSON.stringify(record)).not.toContain(A);

    const r = model({ recoveryState: record });
    expect((await r.requestAdmission('p9', join('s1'))).reason).toBe('seat-unavailable');
    const reclaimed = await r.requestAdmission('p1', rejoin('s1', A));
    expect(reclaimed).toMatchObject({ ok: true, seat: { id: 's1', name: 'Aria' }, effects: { disconnect: [], replaced: [] } });
    const B = reclaimed.credential;
    expect(B).not.toBe(A);
    expect(await r.credentialValid('s1', A)).toBe(false);
    expect(await r.credentialValid('s1', B)).toBe(true);
    expect((await r.requestAdmission('p2', rejoin('s1', A))).reason).toBe('invalid-credential');

    // 7A.1 survives: B presented on another transport while p1 still looks connected takes the seat over.
    const takeover = await r.requestAdmission('p3', rejoin('s1', B));
    expect(takeover).toMatchObject({ ok: true, effects: { disconnect: [], replaced: ['p1'] } });
    const C = takeover.credential;
    expect(new Set([A, B, C]).size).toBe(3);
    expect(r.admittedSeat('p1')).toBeNull();
    expect(r.admittedSeat('p3')).toBe('s1');
    r.peerDisconnected('p1'); // the stale transport's close
    expect(r.seats()[0]).toMatchObject({ state: 'claimed', peerId: 'p3' });
    expect(await r.credentialValid('s1', B)).toBe(false);
    expect(await r.credentialValid('s1', C)).toBe(true);
    expect(r.exportRecoveryState().seats[0].claim).toEqual({ credentialVerifier: sha256Hex(C) });
  });

  it('a wrong or another seat credential does not reclaim a restored claim', async () => {
    const m = model();
    m.createSeat('A');
    m.createSeat('B');
    const A = (await m.requestAdmission('p1', join('s1'))).credential;
    const Bcred = (await m.requestAdmission('p2', join('s2'))).credential;
    const r = restore(m);
    expect((await r.requestAdmission('p3', rejoin('s1', Bcred))).reason).toBe('invalid-credential');
    expect((await r.requestAdmission('p4', rejoin('s1', 'Z'.repeat(43)))).reason).toBe('invalid-credential');
    expect((await r.requestAdmission('p5', rejoin('s1', A))).ok).toBe(true);
  });

  for (const [action, expected] of [
    ['kickSeat', 'available'],
    ['resetSeat', 'available'],
    ['disableSeat', 'disabled'],
  ]) {
    it(`${action} after a restore and reclaim ends the claim exactly as before; the credential dies`, async () => {
      const m = model();
      m.createSeat('A');
      const A = (await m.requestAdmission('p0', join('s1'))).credential;
      const r = restore(m);
      const B = (await r.requestAdmission('p1', rejoin('s1', A))).credential;
      const effects = r[action]('s1');
      expect(effects.disconnect).toEqual([{ peerId: 'p1', reason: { kickSeat: 'kicked', resetSeat: 'seat-reset', disableSeat: 'seat-disabled' }[action] }]);
      expect(r.seats()[0].state).toBe(expected);
      expect(await r.credentialValid('s1', B)).toBe(false);
      expect((await r.requestAdmission('p2', rejoin('s1', B))).reason).toBe('invalid-credential');
      expect(r.exportRecoveryState().seats[0].claim).toBeNull();
    });
  }

  it('kick, reset or disable of a restored claim nobody has reclaimed yet: nobody to disconnect, the claim ends', async () => {
    for (const action of ['kickSeat', 'resetSeat', 'disableSeat']) {
      const m = model();
      m.createSeat('A');
      const A = (await m.requestAdmission('p0', join('s1'))).credential;
      const r = restore(m);
      expect(r[action]('s1')).toEqual({ disconnect: [] });
      expect((await r.requestAdmission('p1', rejoin('s1', A))).reason).toBe('invalid-credential');
    }
  });

  it('leave after a restore and reclaim releases the seat exactly as before', async () => {
    const m = model();
    m.createSeat('A');
    const A = (await m.requestAdmission('p0', join('s1'))).credential;
    const r = restore(m);
    const B = (await r.requestAdmission('p1', rejoin('s1', A))).credential;
    expect(r.peerLeft('p1')).toEqual({ disconnect: [{ peerId: 'p1', reason: 'left' }] });
    expect(r.seats()[0].state).toBe('available');
    expect(await r.credentialValid('s1', B)).toBe(false);
    expect((await r.requestAdmission('p2', join('s1'))).ok).toBe(true);
  });
});

describe('the record follows every change', () => {
  it('add, rename, enable/disable, join, rejoin, kick, reset, leave, lock and password are all reflected at once', async () => {
    const m = model();
    const seatsOf = () => m.exportRecoveryState().seats.map((s) => [s.id, s.name, s.enabled, s.claim && s.claim.credentialVerifier]);
    m.createSeat('A');
    m.createSeat('B');
    expect(seatsOf()).toEqual([
      ['s1', 'A', true, null],
      ['s2', 'B', true, null],
    ]);
    m.renameSeat('s2', 'Bee');
    m.disableSeat('s2');
    expect(seatsOf()[1]).toEqual(['s2', 'Bee', false, null]);
    m.enableSeat('s2');
    const c1 = (await m.requestAdmission('p1', join('s1'))).credential;
    expect(seatsOf()[0][3]).toBe(sha256Hex(c1));
    m.peerDisconnected('p1');
    const c2 = (await m.requestAdmission('p2', rejoin('s1', c1))).credential;
    expect(seatsOf()[0][3]).toBe(sha256Hex(c2));
    m.kickSeat('s1');
    expect(seatsOf()[0][3]).toBeNull();
    await m.requestAdmission('p3', join('s2'));
    m.resetSeat('s2');
    expect(seatsOf()[1][3]).toBeNull();
    await m.requestAdmission('p4', join('s1'));
    m.peerLeft('p4');
    expect(seatsOf()[0][3]).toBeNull();
    m.setLocked(true);
    expect(m.exportRecoveryState().locked).toBe(true);
    m.setLocked(false);
    expect(m.exportRecoveryState().locked).toBe(false);
    await m.setPassword('one');
    const v1 = m.exportRecoveryState().passwordVerifier;
    await m.setPassword('two');
    const v2 = m.exportRecoveryState().passwordVerifier;
    expect(v2).not.toEqual(v1); // replaced entirely: a new salt and hash
    expect(v2.salt).not.toBe(v1.salt);
    await m.setPassword(null);
    expect(m.exportRecoveryState().passwordVerifier).toBeNull();
    expect(m.exportRecoveryState().nextSeat).toBe(3);
  });
});
