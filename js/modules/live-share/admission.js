/**
 * Live Share Milestone 5B.1: the session host's room and admission model (planning doc §7-§9, §22).
 *
 * One model per Live Share session, held in the session host page's memory only: nothing is
 * persisted here (host-refresh recovery is Milestone 7C; 7C.1 adds exportRecoveryState() and a strict
 * restore, below). The host is authoritative: every claim is decided here, synchronously, one at a
 * time, so two requests can never both win a seat. A WebRTC connection
 * is not authorization: a peer is admitted only by requestAdmission(). 5B.2 wires this into real peers;
 * until then nothing in the product uses it.
 *
 * Seats. Each seat has a stable internal id (not a secret, never authentication), a display name and
 * an enabled flag, and at most one claim: { peerId, verifier, connected } (7C.1: the credential's
 * verifier, never the credential itself; peerId is null for a claim restored from a recovery record). Every seat is in exactly
 * one of these states, derived from those fields (seatState()):
 *   'available'               enabled, no claim
 *   'claimed'                 claimed, its player connected (claim.connected)
 *   'claimed-disconnected'    claimed, its player's connection closed; the credential stays valid, so
 *                             the seat can be reclaimed with it (as can a 'claimed' seat: 7A.1; a
 *                             reconnecting client is Milestone 7A.2)
 *   'disabled'                not enabled; never claimed (disabling a claimed seat releases it)
 * A disabled seat never has a claim, and a connected claim's peer id is admitted to that seat only.
 *
 * Credentials (§8). On admission the seat gets a temporary seat-session credential: 32 random bytes
 * (crypto.getRandomValues), base64url, 43 characters, an opaque capability scoped to this session and
 * this seat. Not derived from anything: not the seat id or name, not the password, not a counter or
 * time. Valid only while that seat's claim holds it; kick, reset, disable and session end invalidate
 * it, every successful reclaim replaces it, and another session (another model) never knows it. Never
 * in diagnostics or admission state. Milestone 7C.1: the model keeps only its verifier, SHA-256 of
 * the credential (credential-verifier.js). The raw credential exists only in the decision that issues
 * it and in the join-result that carries it to the player.
 *
 * Password (§9). Optional, DM-only, exact comparison (no trim, no normalization), 1-128 UTF-16 code
 * units. Checked before any seat is claimed; a failure claims nothing. Changing or removing it affects
 * new admissions only. The lock is separate: a locked room refuses new claims even with the password.
 * Milestone 7C.1: the model keeps only a PBKDF2 verifier (password-verifier.js), never the plaintext;
 * setPassword() is asynchronous and the last call wins.
 *
 * Asynchronous edge, synchronous decision (7C.1). Hashing and PBKDF2 are WebCrypto, so asynchronous.
 * They all happen in prepareAdmission(), which reads the current password verifier and returns a proof
 * (the presented credential's verifier, the result of the password check tagged with the password's
 * generation, and a freshly issued credential with its verifier). decideAdmission() is still the one
 * synchronous decision, made against the state at that moment: throttles, lock, seat, and whether the
 * proof's password check is for the password that is current now. If the password changed (or was set)
 * after the check began, the decision asks for a new proof ({ retry: true }) instead of using it; this
 * counts nothing. A password removed meanwhile just isn't checked. A throttled peer or room derives
 * nothing. requestAdmission() runs both, in a loop, for callers with nothing to check in between; the
 * session host (session-players.js) runs them itself, one request at a time per peer.
 *
 * Every request, in this order: peer id well-formed -> peer not throttled (request and failure limits)
 * -> request well-formed -> session running. Then, for a NEW CLAIM (join-request), as §7 orders it:
 *   room failure limit not tripped -> room not locked -> password -> seat exists -> seat enabled ->
 *   seat available -> peer holds no seat -> claim + credential.
 * For a RECLAIM (rejoin-request, with a credential; allowed while locked, no password, and never held
 * back by the room failure limit):
 *   peer holds no seat -> credential is that seat's, in this session -> re-admit with a NEW credential
 *   (the presented one dies at once).
 * Milestone 7A.1: the credential is the authority, so a claim whose old transport still looks
 * connected is taken over too (there is no liveness signal: a mobile player's reconnect usually
 * arrives before the host learns the old connection died). The old peer stops being admitted in the
 * same decision; the result's effects.replaced names it, so the caller closes its transport quietly
 * (no session-ended: being replaced by your own reconnect is not a removal). The first valid reclaim
 * wins and rotates; any other presenting the same credential afterwards gets 'invalid-credential'.
 * Failures count towards the per-peer failure limit: a bad password, an invalid credential, a malformed
 * request. Only a bad password also counts room-wide: the room limit exists to stop password guessing
 * across rotating peer ids, so a room without a password can't be throttled room-wide at all, and
 * credential guesses (256 bits) or malformed spam can't block anyone else's join or reclaim.
 *
 * Operations that remove a player return effects: { disconnect: [{ peerId, reason }] } for 5B.2 to
 * enforce (send session-ended with that reason, close the link). endSession lists the admitted peers;
 * 5B.2 also tells every unadmitted open link, which this model doesn't track.
 *
 * Decisions this module makes (recorded in ADR §6.3; the planning doc leaves them open):
 *   - kick and reset leave the seat in the same state (available, credential invalidated); they differ
 *     only in the reason the removed player is given ('kicked' / 'seat-reset'). A kick is not a ban:
 *     the player may join again unless the DM also locks the room, sets a password or disables the seat;
 *   - disabling a claimed seat releases it like a reset (reason 'seat-disabled');
 *   - a player who leaves releases its seat (reason 'left');
 *   - a peer holds one seat at a time ('already-admitted');
 *   - every successful reclaim rotates the credential, so a copied credential works at most once and
 *     an old one never comes back. (The cost, a player stranded if the result carrying the new
 *     credential is lost, matters once a reconnecting client exists: Milestone 7.)
 *
 * Recovery (7C.1). exportRecoveryState() returns plain JSON-safe data: the next seat number, the lock,
 * the password verifier and every seat (id, name, enabled, the claim's credential verifier). Never a
 * peer id, a connection state, a raw credential, the plaintext password, throttle state or counts.
 * createAdmissionModel({ recoveryState }) restores one after a strict check (parseRecoveryState): the
 * whole record or nothing. Every restored claim is claimed-disconnected (no connection survives a host
 * refresh), so the seat stays reserved and its player can reclaim it with its credential as usual.
 *
 * Results. A successful decision returns { ok, seat, credential, effects }, effects being
 * { disconnect: [], replaced: [peerId] } (replaced: the transport a reclaim took the seat from, at
 * most one). effects are host-internal: protocol-v1's encodeJoinResult copies only seat and
 * credential, so no peer id ever reaches a player.
 */
import { createAttemptLimiter } from './admission-throttle.js';
import { CREDENTIAL_BYTES, CREDENTIAL_PATTERN, isCredential, isCredentialVerifier, generateCredential, credentialVerifier, issueCredential, sameVerifier } from './credential-verifier.js';
import { PASSWORD_KDF, createPasswordVerifier, verifyPassword, isPasswordVerifier } from './password-verifier.js';

export { CREDENTIAL_BYTES, CREDENTIAL_PATTERN, isCredential, generateCredential };

export const MAX_SEATS = 32; // a generous table; bounds memory and the admission-state message
export const MAX_SEAT_NAME = 40;
export const MAX_PASSWORD_LENGTH = 128;
export const RECOVERY_STATE_VERSION = 1;
const MAX_SEAT_NUMBER = 999999; // seat ids are s1..s999999
// How many times one request is prepared again because the password changed while it was checked.
const MAX_PREPARE_ATTEMPTS = 3;
const SEAT_ID = /^s[1-9][0-9]{0,5}$/;
const PEER_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Admission throttling (§9, §22). Per peer: 5 failures a minute, and 20 requests of any kind per 10 s
// (malformed spam included), which bounds the work one peer causes. Room-wide: 20 wrong passwords a
// minute, so rotating peer ids gets no more guesses. While the room limit is tripped new claims wait;
// a flood of wrong passwords can keep it tripped as long as the flood lasts, but reclaims with a valid
// credential still get in, and a room without a password is never room-throttled.
export const THROTTLE = Object.freeze({
  peerFailures: { limit: 5, windowMs: 60000 },
  roomFailures: { limit: 20, windowMs: 60000 },
  peerRequests: { limit: 20, windowMs: 10000 },
  maxTrackedPeers: 64,
});

export const isSeatId = (v) => typeof v === 'string' && SEAT_ID.test(v);
export const isPasswordValue = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_PASSWORD_LENGTH;
const isPeerId = (v) => typeof v === 'string' && PEER_ID.test(v);
const isSeatName = (v) => typeof v === 'string' && v.trim().length >= 1 && v.length <= MAX_SEAT_NAME;

const exactKeys = (obj, keys) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const own = Object.keys(obj).sort();
  const want = [...keys].sort();
  return own.length === want.length && own.every((k, i) => k === want[i]);
};
const seatNumber = (id) => Number(id.slice(1));

/**
 * Strictly check a recovery record (exportRecoveryState's shape) before anything is restored from it.
 * Returns { ok: true, value } with a detached copy, or { ok: false, error } (a fixed string). Stored data
 * is not trusted for being local: every field, length, encoding and relation is checked.
 */
export function parseRecoveryState(state) {
  const fail = (error) => ({ ok: false, error });
  if (!exactKeys(state, ['v', 'nextSeat', 'locked', 'passwordVerifier', 'seats'])) return fail('bad record shape');
  if (state.v !== RECOVERY_STATE_VERSION) return fail('unknown version');
  if (!Number.isInteger(state.nextSeat) || state.nextSeat < 1 || state.nextSeat > MAX_SEAT_NUMBER + 1) return fail('bad nextSeat');
  if (typeof state.locked !== 'boolean') return fail('bad lock');
  if (state.passwordVerifier !== null && !isPasswordVerifier(state.passwordVerifier)) return fail('bad password verifier');
  if (!Array.isArray(state.seats) || state.seats.length > MAX_SEATS) return fail('bad seats');
  const ids = new Set();
  const seats = [];
  for (const seat of state.seats) {
    if (!exactKeys(seat, ['id', 'name', 'enabled', 'claim'])) return fail('bad seat shape');
    if (!isSeatId(seat.id) || seatNumber(seat.id) >= state.nextSeat) return fail('bad seat id');
    if (ids.has(seat.id)) return fail('duplicate seat id');
    ids.add(seat.id);
    if (!isSeatName(seat.name)) return fail('bad seat name');
    if (typeof seat.enabled !== 'boolean') return fail('bad seat enabled');
    if (seat.claim !== null) {
      if (!exactKeys(seat.claim, ['credentialVerifier']) || !isCredentialVerifier(seat.claim.credentialVerifier)) return fail('bad claim');
      if (!seat.enabled) return fail('claimed disabled seat');
    }
    seats.push({ id: seat.id, name: seat.name, enabled: seat.enabled, claim: seat.claim && { credentialVerifier: seat.claim.credentialVerifier } });
  }
  const passwordVerifier = state.passwordVerifier && { salt: state.passwordVerifier.salt, iterations: state.passwordVerifier.iterations, hash: state.passwordVerifier.hash };
  return { ok: true, value: { v: RECOVERY_STATE_VERSION, nextSeat: state.nextSeat, locked: state.locked, passwordVerifier, seats } };
}

export function seatState(seat) {
  if (!seat.enabled) return 'disabled';
  if (!seat.claim) return 'available';
  return seat.claim.connected ? 'claimed' : 'claimed-disconnected';
}

// A monotonic clock where there is one, so a wall-clock correction can't stretch a window.
const monotonicNow = () => (globalThis.performance && typeof globalThis.performance.now === 'function' ? globalThis.performance.now() : Date.now());

/**
 * @param {object} [options]
 * @param {Crypto} [options.crypto]
 * @param {() => number} [options.now]
 * @param {number} [options.passwordIterations]  PBKDF2 rounds for new password verifiers (tests use fewer)
 * @param {object} [options.recoveryState]       an exportRecoveryState() record to restore; throws if invalid
 */
export function createAdmissionModel({ crypto: cryptoObj = globalThis.crypto, now = monotonicNow, passwordIterations = PASSWORD_KDF.iterations, recoveryState } = {}) {
  const seats = new Map(); // id -> { id, name, enabled, claim: null | { peerId, verifier, connected } }
  const admitted = new Map(); // peerId -> seatId (connected peers admitted to a seat)
  let nextSeat = 1;
  let passwordVerifier = null; // { salt, iterations, hash } (password-verifier.js), never the plaintext
  let passwordGeneration = 0; // changes whenever the password does: a check is valid for one generation
  let passwordCalls = 0; // setPassword calls, so the last call wins over a slower earlier derivation
  let locked = false;
  let ended = false;
  const limits = {
    peerFailures: createAttemptLimiter({ ...THROTTLE.peerFailures, maxKeys: THROTTLE.maxTrackedPeers, now }),
    roomFailures: createAttemptLimiter({ ...THROTTLE.roomFailures, maxKeys: 1, now }),
    peerRequests: createAttemptLimiter({ ...THROTTLE.peerRequests, maxKeys: THROTTLE.maxTrackedPeers, now }),
  };
  const stats = { accepted: 0, rejected: 0, throttled: 0, lastRejection: null };

  // failure: 'peer' counts towards the peer's failure limit; 'room' (wrong passwords only) towards
  // both the peer's and the room's.
  const reject = (reason, peerId, { failure = null } = {}) => {
    stats.rejected += 1;
    stats.lastRejection = reason;
    if (failure && isPeerId(peerId)) {
      limits.peerFailures.record(peerId);
      if (failure === 'room') limits.roomFailures.record('room');
    }
    return { ok: false, reason };
  };
  const throttled = (peerId) => {
    stats.throttled += 1;
    return reject('throttled', peerId);
  };

  // Ends a seat's claim: its credential stops working at once; a connected player must be removed.
  function release(seat, reason) {
    const effects = { disconnect: [] };
    if (!seat.claim) return effects;
    const { peerId, connected } = seat.claim;
    seat.claim = null;
    if (connected) {
      admitted.delete(peerId);
      effects.disconnect.push({ peerId, reason });
    }
    return effects;
  }

  const live = () => {
    if (ended) throw new Error('the session has ended');
  };
  const seatOf = (seatId) => {
    const seat = isSeatId(seatId) ? seats.get(seatId) : null;
    if (!seat) throw new Error('unknown seat');
    return seat;
  };

  function admit(seat, peerId, verifier) {
    seat.claim = { peerId, verifier, connected: true };
    admitted.set(peerId, seat.id);
    stats.accepted += 1;
  }

  function applyPassword(verifier) {
    passwordVerifier = verifier;
    passwordGeneration += 1;
  }

  if (recoveryState !== undefined) {
    const parsed = parseRecoveryState(recoveryState);
    if (!parsed.ok) throw new Error(`invalid recovery state: ${parsed.error}`);
    const r = parsed.value;
    nextSeat = r.nextSeat;
    locked = r.locked;
    if (r.passwordVerifier) applyPassword(r.passwordVerifier);
    for (const seat of r.seats) {
      // No connection survives a host refresh: every claim comes back claimed-disconnected.
      seats.set(seat.id, { id: seat.id, name: seat.name, enabled: seat.enabled, claim: seat.claim ? { peerId: null, verifier: seat.claim.credentialVerifier, connected: false } : null });
    }
  }

  /**
   * The one admission decision, synchronous, against the state now. `proof` comes from
   * prepareAdmission() for this request. Returns a result, or { ok: false, retry: true } when the proof's
   * password check is not for the current password (prepare again; nothing was counted).
   */
  function decide(peerId, request, proof) {
    if (!isPeerId(peerId)) return reject('malformed-request', null);
    if (!limits.peerRequests.allowed(peerId) || !limits.peerFailures.allowed(peerId)) return throttled(peerId);
    if (!proof || !proof.issued || !isCredentialVerifier(proof.issued.verifier)) throw new Error('decideAdmission needs a proof from prepareAdmission');
    const attempt = Number.isInteger(proof.attempt) ? proof.attempt : 0;
    if (attempt === 0) limits.peerRequests.record(peerId); // one request, counted once however often it is prepared
    if (!request || typeof request !== 'object' || !isSeatId(request.seatId)) return reject('malformed-request', peerId, { failure: 'peer' });
    if (ended) return reject('session-ended', peerId);

    if (request.kind === 'rejoin') {
      if (!isCredential(request.credential)) return reject('malformed-request', peerId, { failure: 'peer' });
      if (admitted.has(peerId)) return reject('already-admitted', peerId);
      const seat = seats.get(request.seatId);
      if (!seat || !seat.claim || !sameVerifier(seat.claim.verifier, proof.presented)) return reject('invalid-credential', peerId, { failure: 'peer' });
      // Milestone 7A.1: the credential is the authority, whether or not the claim's old transport
      // still looks connected (a mobile reconnect usually arrives before the host notices the old
      // one died). The old peer stops being admitted here, before anything else runs, so nothing it
      // does later (a message, its link closing, peerDisconnected) can touch the new claim.
      const replaced = seat.claim.connected && seat.claim.peerId !== peerId ? [seat.claim.peerId] : [];
      for (const old of replaced) admitted.delete(old);
      admit(seat, peerId, proof.issued.verifier); // rotated: the presented credential dies now
      return { ok: true, seat: { id: seat.id, name: seat.name }, credential: proof.issued.credential, effects: { disconnect: [], replaced } };
    }

    if (request.kind !== 'join') return reject('malformed-request', peerId, { failure: 'peer' });
    if (request.password !== undefined && !isPasswordValue(request.password)) return reject('malformed-request', peerId, { failure: 'peer' });
    if (!limits.roomFailures.allowed('room')) return throttled(peerId);
    if (locked) return reject('room-locked', peerId);
    if (passwordVerifier !== null) {
      // The check must be for the password that is current now, not one changed meanwhile.
      if (proof.passwordOk === undefined || proof.passwordGeneration !== passwordGeneration) {
        if (attempt + 1 < MAX_PREPARE_ATTEMPTS) return { ok: false, retry: true };
        return reject('bad-password', peerId); // the DM kept changing it: refused, not counted as a guess
      }
      if (proof.passwordOk !== true) return reject('bad-password', peerId, { failure: 'room' });
    }
    const seat = seats.get(request.seatId);
    if (!seat) return reject('unknown-seat', peerId);
    if (!seat.enabled) return reject('seat-disabled', peerId);
    if (seat.claim) return reject('seat-unavailable', peerId);
    if (admitted.has(peerId)) return reject('already-admitted', peerId);
    admit(seat, peerId, proof.issued.verifier);
    return { ok: true, seat: { id: seat.id, name: seat.name }, credential: proof.issued.credential, effects: { disconnect: [], replaced: [] } };
  }

  /**
   * The asynchronous part of a request: hashing and PBKDF2, no decision and no state change. Reads the
   * current password verifier and tags its result with that password's generation.
   */
  async function prepare(peerId, request, { attempt = 0 } = {}) {
    const proof = { attempt, issued: await issueCredential(cryptoObj), presented: null, passwordGeneration, passwordOk: undefined };
    if (!request || typeof request !== 'object') return proof;
    if (request.kind === 'rejoin') {
      // A reclaim never involves the room password.
      if (isCredential(request.credential)) proof.presented = await credentialVerifier(request.credential, cryptoObj);
      return proof;
    }
    if (request.kind !== 'join' || passwordVerifier === null) return proof;
    // A throttled peer or room is refused without deriving anything (the decision says 'throttled').
    const allowed = isPeerId(peerId) && limits.peerRequests.allowed(peerId) && limits.peerFailures.allowed(peerId) && limits.roomFailures.allowed('room');
    if (!allowed) return proof;
    const verifier = passwordVerifier;
    proof.passwordGeneration = passwordGeneration;
    proof.passwordOk = isPasswordValue(request.password) ? await verifyPassword(verifier, request.password, { crypto: cryptoObj }) : false;
    return proof;
  }

  return {
    // ---- DM configuration ----------------------------------------------------------------------

    createSeat(name) {
      live();
      if (!isSeatName(name)) throw new Error('bad seat name');
      if (seats.size >= MAX_SEATS || nextSeat > MAX_SEAT_NUMBER) throw new Error('too many seats');
      const seat = { id: `s${nextSeat++}`, name, enabled: true, claim: null };
      seats.set(seat.id, seat);
      return seat.id;
    },

    /** A new label only: the claim and its credential are untouched. */
    renameSeat(seatId, name) {
      live();
      if (!isSeatName(name)) throw new Error('bad seat name');
      seatOf(seatId).name = name;
    },

    enableSeat(seatId) {
      live();
      seatOf(seatId).enabled = true;
    },

    /** Disabling a claimed seat releases it (its player is removed, its credential invalidated). */
    disableSeat(seatId) {
      live();
      const seat = seatOf(seatId);
      const effects = release(seat, 'seat-disabled');
      seat.enabled = false;
      return effects;
    },

    /** Kick: the player is removed, the credential invalidated, the seat available again. */
    kickSeat(seatId) {
      live();
      return release(seatOf(seatId), 'kicked');
    },

    /** Reset: the same seat outcome as a kick (available, credential invalidated); reason 'seat-reset'. */
    resetSeat(seatId) {
      live();
      return release(seatOf(seatId), 'seat-reset');
    },

    /**
     * null removes the password (at once). A string derives a new verifier (a fresh salt) and replaces
     * the old one; the plaintext is not kept. Asynchronous; the last call wins (a slower earlier one is
     * discarded). Affects new admissions only.
     */
    async setPassword(value) {
      live();
      if (value !== null && !isPasswordValue(value)) throw new Error('bad password');
      const call = ++passwordCalls;
      if (value === null) return void applyPassword(null);
      const verifier = await createPasswordVerifier(value, { iterations: passwordIterations, crypto: cryptoObj });
      if (call !== passwordCalls || ended) return;
      applyPassword(verifier);
    },

    setLocked(value) {
      live();
      locked = !!value;
    },

    // ---- Players ---------------------------------------------------------------------------------

    /**
     * `request` is a validated join-request ({ seatId, password? }) or rejoin-request ({ seatId,
     * credential }) from `peerId`, an ephemeral transport id (never authentication).
     *   prepareAdmission(peerId, request, { attempt })  async: the proof (no decision, no state change)
     *   decideAdmission(peerId, request, proof)         sync: the decision, or { retry: true }
     *   requestAdmission(peerId, request)               async: both, until decided
     * A decision is { ok: true, seat: { id, name }, credential, effects: { disconnect, replaced } } or
     * { ok: false, reason } with a JOIN_REJECT_REASONS code (protocol-v1.js).
     */
    prepareAdmission: prepare,
    decideAdmission: decide,
    async requestAdmission(peerId, request) {
      for (let attempt = 0; ; attempt++) {
        const result = decide(peerId, request, await prepare(peerId, request, { attempt }));
        if (!result.retry) return result;
      }
    },

    /** The peer's connection closed: its seat stays claimed (and reclaimable) but disconnected. */
    peerDisconnected(peerId) {
      const seatId = admitted.get(peerId);
      if (seatId === undefined) return;
      admitted.delete(peerId);
      const seat = seats.get(seatId);
      if (seat && seat.claim && seat.claim.peerId === peerId) seat.claim.connected = false;
    },

    /** The player left the room (a leave message): its seat is released, available again. */
    peerLeft(peerId) {
      const seatId = admitted.get(peerId);
      if (seatId === undefined) return { disconnect: [] };
      return release(seats.get(seatId), 'left');
    },

    /** Whether `peerId` is admitted now (connected and holding a seat), and to which seat. */
    admittedSeat(peerId) {
      const seatId = admitted.get(peerId);
      return seatId === undefined ? null : seatId;
    },

    /**
     * Whether `credential` is the live credential of `seatId` in this session (async: it is hashed). For
     * tests only (the DM never holds credentials): never call it with peer input, as it skips
     * throttling. Peers reclaim through requestAdmission.
     */
    async credentialValid(seatId, credential) {
      if (!isSeatId(seatId) || !isCredential(credential)) return false;
      const presented = await credentialVerifier(credential, cryptoObj);
      const seat = seats.get(seatId);
      return !!(seat && seat.claim && sameVerifier(seat.claim.verifier, presented));
    },

    /**
     * Session end: every admitted player is removed, every credential, seat, password, lock and
     * throttle state is discarded. The model refuses everything afterwards; a new session is a new
     * model, which knows none of this one's credentials.
     */
    endSession() {
      if (ended) return { disconnect: [] };
      const effects = { disconnect: [...admitted.keys()].map((peerId) => ({ peerId, reason: 'ended' })) };
      ended = true;
      seats.clear();
      admitted.clear();
      passwordCalls += 1; // a derivation still running is discarded
      applyPassword(null);
      locked = false;
      Object.values(limits).forEach((l) => l.clear());
      return effects;
    },

    get ended() {
      return ended;
    },

    /**
     * What an unadmitted player may know to join (§7 step 4): the lock, whether a password is
     * required, and the enabled seats with their names and whether they can be claimed. Never the
     * password, a credential, a peer id, claim details or anything about shared surfaces.
     */
    admissionState() {
      return {
        locked,
        passwordRequired: passwordVerifier !== null,
        seats: [...seats.values()].filter((s) => s.enabled).map((s) => ({ id: s.id, name: s.name, available: !s.claim })),
      };
    },

    /** The DM's view of the seats: states, names and the connected peer (no credentials, no password). */
    seats() {
      return [...seats.values()].map((s) => ({ id: s.id, name: s.name, state: seatState(s), peerId: s.claim && s.claim.connected ? s.claim.peerId : null }));
    },

    /** Counts only: never the password, a credential or a peer id. */
    diagnostics() {
      const states = { available: 0, claimed: 0, 'claimed-disconnected': 0, disabled: 0 };
      for (const s of seats.values()) states[seatState(s)] += 1;
      return { ended, locked, passwordSet: passwordVerifier !== null, seats: states, admitted: admitted.size, ...stats };
    },

    /**
     * Milestone 7C.1: what a host recovery record may hold (7C.2 stores it). Plain, JSON-safe, detached
     * data: the next seat number, the lock, the password verifier and the seats with their claims'
     * credential verifiers. Never a peer id, a connection state, a raw credential, the plaintext
     * password, throttles or counts. null once the session has ended.
     */
    exportRecoveryState() {
      if (ended) return null;
      return {
        v: RECOVERY_STATE_VERSION,
        nextSeat,
        locked,
        passwordVerifier: passwordVerifier && { salt: passwordVerifier.salt, iterations: passwordVerifier.iterations, hash: passwordVerifier.hash },
        seats: [...seats.values()].map((s) => ({ id: s.id, name: s.name, enabled: s.enabled, claim: s.claim ? { credentialVerifier: s.claim.verifier } : null })),
      };
    },
  };
}
