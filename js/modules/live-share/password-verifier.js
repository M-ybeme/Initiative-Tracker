/**
 * Live Share Milestone 7C.1: the session host's room-password verifier.
 *
 * The host keeps no plaintext room password. Setting a password derives a verifier:
 *   PBKDF2-HMAC-SHA-256, a fresh 16-byte random salt per set, PASSWORD_KDF.iterations rounds, 32 bytes
 * stored as { salt, iterations, hash } (salt and hash base64url). A candidate from a join-request is
 * checked by deriving it with the verifier's own salt and iterations and comparing the result in
 * constant time. Only the verifier is kept, and only it may go into a host recovery record (7C.2).
 *
 * Exact semantics (planning doc §9): the password is compared exactly, no trim, no normalization, as
 * UTF-16 code units. So the bytes derived are the UTF-16LE code units of the string, not UTF-8:
 * TextEncoder replaces every lone surrogate with U+FFFD, which would make two different passwords
 * derive the same key.
 *
 * Cost: 600,000 iterations measured ~58 ms per derivation in Chromium 143 on a desktop (2026-12-05;
 * 100k ~10 ms, 310k ~30 ms). It runs on the DM's machine once per password join attempt and once per
 * Set, never for a credential reclaim. Tests inject a smaller count; a stored verifier must be within
 * PASSWORD_KDF.minIterations..maxIterations.
 */

export const PASSWORD_KDF = Object.freeze({
  iterations: 600000,
  minIterations: 10000,
  maxIterations: 5000000,
  saltBytes: 16,
  hashBytes: 32,
});

const SALT_PATTERN = /^[A-Za-z0-9_-]{22}$/; // 16 bytes
const HASH_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 bytes

const toBase64Url = (bytes) => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (text) => {
  const binary = globalThis.atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

// The exact UTF-16 code units, little-endian: one string, one byte sequence, lone surrogates included.
function passwordBytes(password) {
  const bytes = new Uint8Array(password.length * 2);
  for (let i = 0; i < password.length; i++) {
    const unit = password.charCodeAt(i);
    bytes[2 * i] = unit & 0xff;
    bytes[2 * i + 1] = unit >> 8;
  }
  return bytes;
}

async function derive(password, salt, iterations, cryptoObj) {
  const key = await cryptoObj.subtle.importKey('raw', passwordBytes(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await cryptoObj.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, PASSWORD_KDF.hashBytes * 8);
  return new Uint8Array(bits);
}

/** Whether `v` is a well-formed stored verifier: exactly { salt, iterations, hash }, in range. */
export function isPasswordVerifier(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.length !== 3 || keys[0] !== 'hash' || keys[1] !== 'iterations' || keys[2] !== 'salt') return false;
  return (
    typeof v.salt === 'string' &&
    SALT_PATTERN.test(v.salt) &&
    typeof v.hash === 'string' &&
    HASH_PATTERN.test(v.hash) &&
    Number.isInteger(v.iterations) &&
    v.iterations >= PASSWORD_KDF.minIterations &&
    v.iterations <= PASSWORD_KDF.maxIterations
  );
}

/** Derive a new verifier for `password` (a fresh salt every time). The caller validates the password. */
export async function createPasswordVerifier(password, { iterations = PASSWORD_KDF.iterations, crypto: cryptoObj = globalThis.crypto } = {}) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('bad password');
  const salt = new Uint8Array(PASSWORD_KDF.saltBytes);
  cryptoObj.getRandomValues(salt);
  const hash = await derive(password, salt, iterations, cryptoObj);
  return { salt: toBase64Url(salt), iterations, hash: toBase64Url(hash) };
}

/** Whether `candidate` is the password `verifier` was made from. Malformed input is simply false. */
export async function verifyPassword(verifier, candidate, { crypto: cryptoObj = globalThis.crypto } = {}) {
  if (!isPasswordVerifier(verifier) || typeof candidate !== 'string' || candidate.length === 0) return false;
  const derived = await derive(candidate, fromBase64Url(verifier.salt), verifier.iterations, cryptoObj);
  const expected = fromBase64Url(verifier.hash);
  if (derived.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) diff |= derived[i] ^ expected[i];
  return diff === 0;
}
