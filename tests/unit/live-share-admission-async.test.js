/**
 * Live Share Milestone 7C.1: asynchronous password checks at the session-player edge
 * (session-players.js + admission.js prepareAdmission/decideAdmission). PBKDF2 runs before the one
 * synchronous decision, one peer's messages at a time, in order. The crypto here is the real WebCrypto,
 * except that PBKDF2 derivations can be held and released in any order, so every race is deterministic.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createSessionPlayers, ADMISSION_QUEUE_LIMIT, MAX_PLAYER_LINKS } from '../../js/modules/live-share/session-players.js';
import { createAdmissionModel, THROTTLE } from '../../js/modules/live-share/admission.js';
import { PASSWORD_KDF } from '../../js/modules/live-share/password-verifier.js';

function heldCrypto() {
  const real = globalThis.crypto;
  const state = { hold: false, pending: [], derivations: 0 };
  const subtle = {
    digest: (...a) => real.subtle.digest(...a),
    importKey: (...a) => real.subtle.importKey(...a),
    deriveBits: (...a) => {
      state.derivations += 1;
      if (!state.hold) return real.subtle.deriveBits(...a);
      return new Promise((resolve, reject) => state.pending.push(() => real.subtle.deriveBits(...a).then(resolve, reject)));
    },
  };
  return { crypto: { getRandomValues: (b) => real.getRandomValues(b), subtle }, state };
}

function fakeLink() {
  const listeners = new Set();
  return {
    sent: [],
    closed: false,
    send(data) {
      if (this.closed) return false;
      this.sent.push(typeof data === 'string' ? JSON.parse(data) : { chunk: true });
      return true;
    },
    bufferedAmount: () => 0,
    on: (type, fn) => type === 'message' && listeners.add(fn),
    off: (type, fn) => listeners.delete(fn),
    close() {
      this.closed = true;
    },
    receive(msg) {
      for (const fn of listeners) fn({ data: JSON.stringify(msg) });
    },
    results() {
      return this.sent.filter((m) => m.type === 'join-result').map((m) => (m.accepted ? `ok:${m.seat.id}` : m.reason));
    },
    types() {
      return this.sent.map((m) => (m.chunk ? 'chunk' : m.type));
    },
  };
}

const join = (seatId, password) => ({ v: 1, type: 'join-request', seatId, ...(password !== undefined ? { password } : {}) });
const rejoin = (seatId, credential) => ({ v: 1, type: 'rejoin-request', seatId, credential });

// Real WebCrypto runs off the main thread: wait for a condition, not a fixed number of ticks.
async function until(predicate, label = 'condition') {
  for (let i = 0; i < 2000; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
  throw new Error(`timed out waiting for ${label}`);
}

let held;
let model;
let players;
let snapshot;
function setup({ recoveryState } = {}) {
  held = heldCrypto();
  snapshot = { schema: 'dmtoolbox.battlemap.player-safe', version: 1, revision: 3, tokens: [] };
  model = createAdmissionModel({ crypto: held.crypto, passwordIterations: PASSWORD_KDF.minIterations, recoveryState });
  players = createSessionPlayers({
    getSnapshot: () => snapshot,
    getAsset: () => null,
    hasAsset: () => false,
    admission: model,
    setTimer: () => 0,
    clearTimer: () => {},
  });
}
function connect(id) {
  const link = fakeLink();
  expect(players.attach(id, link)).toBe(true);
  return link;
}
// Release the held derivation at `index` (default: the oldest) and let what follows it run.
async function release(index = 0) {
  const [run] = held.state.pending.splice(index, 1);
  run();
}

beforeEach(() => setup());

describe('async password checks: the ordinary path is unchanged', () => {
  it('the right password joins; a wrong one claims nothing; the sixth attempt is throttled, counted exactly as before', async () => {
    const a = players.createSeat('A');
    await players.setPassword('right');
    const p1 = connect('p1');
    for (let i = 0; i < THROTTLE.peerFailures.limit; i++) {
      p1.receive(join(a, `wrong${i}`));
      await players.idle();
    }
    expect(p1.results()).toEqual(Array(THROTTLE.peerFailures.limit).fill('bad-password'));
    const derived = held.state.derivations;
    p1.receive(join(a, 'right'));
    await players.idle();
    expect(p1.results().at(-1)).toBe('throttled');
    expect(held.state.derivations).toBe(derived); // a throttled peer costs the host no PBKDF2
    expect(model.diagnostics()).toMatchObject({ accepted: 0, rejected: THROTTLE.peerFailures.limit + 1, throttled: 1 });
    const p2 = connect('p2');
    p2.receive(join(a, 'right'));
    await players.idle();
    expect(p2.results()).toEqual([`ok:${a}`]);
    expect(p2.types()).toContain('surface-snapshot');
  });

  // Milestone 8: PBKDF2 is the host's most expensive admission work (~58 ms per derivation at the
  // production iteration count). Worst case per window: the room limit, plus one derivation already
  // running on each of the most links the host keeps (each peer's queue runs one at a time).
  it('M8: eight concurrent attackers rotating peer ids cost at most roomFailures + MAX_PLAYER_LINKS derivations per window', async () => {
    const clock = { t: 1_000_000 };
    held = heldCrypto();
    model = createAdmissionModel({ crypto: held.crypto, passwordIterations: PASSWORD_KDF.minIterations, now: () => clock.t });
    players = createSessionPlayers({ getSnapshot: () => snapshot, getAsset: () => null, hasAsset: () => false, admission: model, setTimer: () => 0, clearTimer: () => {} });
    const seat = players.createSeat('A');
    await players.setPassword('right');
    const base = held.state.derivations; // setting the password derives once
    const bound = THROTTLE.roomFailures.limit + MAX_PLAYER_LINKS;
    const flood = async (round) => {
      const links = Array.from({ length: MAX_PLAYER_LINKS }, (_, i) => [`r${round}p${i}`, connect(`r${round}p${i}`)]);
      for (const [, link] of links) for (let k = 0; k < ADMISSION_QUEUE_LIMIT + 4; k++) link.receive(join(seat, `guess-${round}-${k}`));
      await players.idle();
      for (const [id] of links) players.detach(id); // fresh peer ids next round
    };
    for (let round = 0; round < 10; round++) await flood(round);
    const firstWindow = held.state.derivations - base;
    expect(firstWindow).toBeGreaterThanOrEqual(THROTTLE.roomFailures.limit);
    expect(firstWindow).toBeLessThanOrEqual(bound);
    // The next window allows the same again, never more.
    clock.t += THROTTLE.roomFailures.windowMs;
    for (let round = 10; round < 20; round++) await flood(round);
    expect(held.state.derivations - base - firstWindow).toBeLessThanOrEqual(bound);
    expect(model.diagnostics().accepted).toBe(0);
  });

  it('the room-wide limit counts each wrong password once: 19 failures leave room for a right one, 20 do not', async () => {
    const seats = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => players.createSeat(n));
    await players.setPassword('right');
    const guess = async (peerId, n) => {
      const link = connect(peerId);
      for (let i = 0; i < n; i++) link.receive(join(seats[0], `g${i}`));
      await players.idle();
      return link;
    };
    await guess('g1', 5);
    await guess('g2', 5);
    await guess('g3', 5);
    await guess('g4', 4); // 19 room failures
    const ok = connect('ok1');
    ok.receive(join(seats[1], 'right'));
    await players.idle();
    expect(ok.results()).toEqual([`ok:${seats[1]}`]);
    const last = connect('g5');
    last.receive(join(seats[0], 'last-guess')); // the 20th
    await players.idle();
    const late = connect('ok2');
    late.receive(join(seats[2], 'right'));
    await players.idle();
    expect(late.results()).toEqual(['throttled']);
  });

  it('a valid reclaim never runs PBKDF2 and ignores password and lock', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await players.idle();
    const credential = p1.sent.find((m) => m.type === 'join-result').credential;
    players.detach('p1');
    players.setLocked(true);
    await players.setPassword('changed');
    const derived = held.state.derivations;
    held.state.hold = true; // any derivation would now hang this test
    const back = connect('p2');
    back.receive(rejoin(a, credential));
    await players.idle();
    expect(back.results()).toEqual([`ok:${a}`]);
    expect(held.state.derivations).toBe(derived);
  });
});

describe('async password checks: ordering', () => {
  it("one peer's requests act in arrival order, even if a later derivation finishes first", async () => {
    const a = players.createSeat('A');
    await players.setPassword('right');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'wrong')); // request A
    p1.receive(join(a, 'right')); // request B
    await until(() => held.state.pending.length >= 1, 'A derivation');
    // B waits behind A: only A is being derived.
    await new Promise((r) => setTimeout(r, 20));
    expect(held.state.pending).toHaveLength(1);
    // Release whatever is newest first: if B had started it would finish before A.
    while (p1.results().length < 2) {
      if (held.state.pending.length) await release(held.state.pending.length - 1);
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(p1.results()).toEqual(['bad-password', `ok:${a}`]);
  });

  it("one peer's slow check holds back no other peer", async () => {
    const a = players.createSeat('A');
    const b = players.createSeat('B');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await until(() => held.state.pending.length === 1, 'p1 derivation');
    const p2 = connect('p2');
    p2.receive(join(b, 'pw'));
    await until(() => held.state.pending.length === 2, 'p2 derivation');
    await release(1); // p2's
    await until(() => p2.results().length === 1, 'p2 result');
    expect(p2.results()).toEqual([`ok:${b}`]);
    expect(p1.results()).toEqual([]); // still checking
    await release(0);
    await until(() => p1.results().length === 1, 'p1 result');
    expect(p1.results()).toEqual([`ok:${a}`]);
  });

  it('a leave sent after a join waits for it: joined, then left', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    p1.receive({ v: 1, type: 'leave' });
    await until(() => held.state.pending.length === 1, 'derivation');
    await release();
    await players.idle();
    expect(p1.results()).toEqual([`ok:${a}`]);
    expect(p1.sent.at(-1)).toMatchObject({ type: 'session-ended', reason: 'left' });
    expect(players.seats()[0].state).toBe('available');
  });

  it(`a peer may have at most ${ADMISSION_QUEUE_LIMIT} messages waiting; more are dropped unread`, async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    for (let i = 0; i < ADMISSION_QUEUE_LIMIT + 3; i++) p1.receive(join(a, `w${i}`));
    expect(players.diagnostics().admissionQueueFull).toBe(3);
    held.state.hold = false;
    while (held.state.pending.length || p1.results().length < 1) {
      if (held.state.pending.length) await release();
      await new Promise((r) => setTimeout(r, 1));
    }
    await players.idle();
    expect(p1.results()).toHaveLength(ADMISSION_QUEUE_LIMIT); // the dropped ones were never answered
  });
});

describe('async password checks: the state changes while a check runs', () => {
  it('the peer disconnects: nothing is claimed, sent or resurrected, even for a new link with the same id', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const old = connect('p1');
    old.receive(join(a, 'pw'));
    await until(() => held.state.pending.length === 1, 'derivation');
    players.detach('p1');
    const again = connect('p1'); // the same transport id, a new link
    await release();
    await players.idle();
    expect(old.results()).toEqual([]);
    expect(again.results()).toEqual([]);
    expect(old.types().filter((t) => t !== 'admission-state')).toEqual([]);
    expect(again.types()).toEqual(['admission-state']);
    expect(players.peerState('p1')).toBe('unadmitted');
    expect(model.admittedSeat('p1')).toBeNull();
    expect(players.seats()[0].state).toBe('available');
    expect(players.diagnostics()).toMatchObject({ admissionAbandoned: 1, admitted: 0 });
  });

  it('the session ends: the check finishes into nothing', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await until(() => held.state.pending.length === 1, 'derivation');
    players.end();
    await release();
    await players.idle();
    expect(p1.results()).toEqual([]);
    expect(model.diagnostics().accepted).toBe(0);
  });

  it('the password changes: the old password no longer admits, the new one does', async () => {
    const a = players.createSeat('A');
    const b = players.createSeat('B');
    await players.setPassword('old');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'old'));
    const p2 = connect('p2');
    p2.receive(join(b, 'new'));
    await until(() => held.state.pending.length === 2, 'both checks against the old password');
    const change = players.setPassword('new');
    await until(() => held.state.pending.length === 3, 'the new verifier');
    await release(2);
    await change;
    // Both stale checks finish now: neither is used; each is checked again against the new password.
    held.state.hold = false;
    await release(0);
    await release(0);
    await players.idle();
    expect(p1.results()).toEqual(['bad-password']);
    expect(p2.results()).toEqual([`ok:${b}`]);
    expect(players.seats()[0].state).toBe('available');
  });

  it('a password set while a no-password join is prepared: the proof is not used; the join must meet the password', async () => {
    const a = model.createSeat('A');
    const proof = await model.prepareAdmission('p1', { kind: 'join', seatId: a }); // no password yet
    await model.setPassword('now-required');
    expect(model.decideAdmission('p1', { kind: 'join', seatId: a }, proof)).toEqual({ ok: false, retry: true });
    expect(model.diagnostics()).toMatchObject({ accepted: 0, rejected: 0 }); // a retry counts nothing
    const again = await model.prepareAdmission('p1', { kind: 'join', seatId: a }, { attempt: 1 });
    expect(model.decideAdmission('p1', { kind: 'join', seatId: a }, again)).toEqual({ ok: false, reason: 'bad-password' });
    const right = await model.prepareAdmission('p2', { kind: 'join', seatId: a, password: 'now-required' });
    expect(model.decideAdmission('p2', { kind: 'join', seatId: a, password: 'now-required' }, right)).toMatchObject({ ok: true });
  });

  it('a password that keeps changing: after three tries the join is refused, not counted as a guess', async () => {
    const a = model.createSeat('A');
    const request = { kind: 'join', seatId: a, password: 'x' };
    await model.setPassword('one');
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      const proof = await model.prepareAdmission('p1', request, { attempt });
      await model.setPassword(`changed${attempt}`);
      result = model.decideAdmission('p1', request, proof);
      if (attempt < 2) expect(result).toEqual({ ok: false, retry: true });
    }
    expect(result).toEqual({ ok: false, reason: 'bad-password' });
    // Not a guess: the peer's failure budget is untouched (five real failures are still needed).
    for (let i = 0; i < THROTTLE.peerFailures.limit; i++) expect((await model.requestAdmission('p1', { ...request, password: `w${i}` })).reason).toBe('bad-password');
    expect((await model.requestAdmission('p1', request)).reason).toBe('throttled');
  });

  it('the password is removed: the join is decided without one, so even a wrong guess admits', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'a wrong guess'));
    await until(() => held.state.pending.length === 1, 'derivation');
    await players.setPassword(null); // applies at once
    await release();
    await players.idle();
    expect(p1.results()).toEqual([`ok:${a}`]);
    expect(model.diagnostics().rejected).toBe(0); // the obsolete failed check counted nothing
  });

  it('the room is locked meanwhile: refused; unlocked meanwhile: admitted (the lock is read at decision time)', async () => {
    const a = players.createSeat('A');
    const b = players.createSeat('B');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await until(() => held.state.pending.length === 1, 'p1 derivation');
    players.setLocked(true);
    await release();
    await until(() => p1.results().length === 1, 'p1 result');
    expect(p1.results()).toEqual(['room-locked']);

    const p2 = connect('p2');
    p2.receive(join(b, 'pw')); // starts while locked
    await until(() => held.state.pending.length === 1, 'p2 derivation');
    players.setLocked(false);
    await release();
    await until(() => p2.results().length === 1, 'p2 result');
    expect(p2.results()).toEqual([`ok:${b}`]);
  });

  it('the seat changes meanwhile: the decision uses the seat as it is now', async () => {
    const a = players.createSeat('A');
    await players.setPassword('pw');
    held.state.hold = true;
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await until(() => held.state.pending.length === 1, 'derivation');
    players.disableSeat(a);
    await release();
    await until(() => p1.results().length === 1, 'result');
    expect(p1.results()).toEqual(['seat-disabled']);
    expect(players.seats()[0].state).toBe('disabled');
  });
});

describe('export -> new session players -> restore (the host-refresh seam, without a refresh)', () => {
  it("a restored host serves a returning player on a new link: credential reclaim, rotation, then the map", async () => {
    const a = players.createSeat('Aria');
    players.createSeat('Brom');
    await players.setPassword('pw');
    players.setLocked(true);
    players.setLocked(false);
    const p1 = connect('p1');
    p1.receive(join(a, 'pw'));
    await players.idle();
    const A = p1.sent.find((m) => m.type === 'join-result').credential;
    const record = JSON.parse(JSON.stringify(model.exportRecoveryState()));
    players.end(); // the old page goes away

    setup({ recoveryState: record });
    const waiting = connect('p7');
    expect(waiting.sent[0]).toMatchObject({ type: 'admission-state', passwordRequired: true, seats: [{ id: a, available: false }, { available: true }] });
    const back = connect('p8');
    back.receive(rejoin(a, A));
    await players.idle();
    const result = back.sent.find((m) => m.type === 'join-result');
    expect(result).toMatchObject({ accepted: true, seat: { id: a, name: 'Aria' } });
    expect(result.credential).not.toBe(A);
    expect(back.types()).toContain('surface-snapshot');
    const thief = connect('p9');
    thief.receive(rejoin(a, A));
    await players.idle();
    expect(thief.results()).toEqual(['invalid-credential']);
  });
});
