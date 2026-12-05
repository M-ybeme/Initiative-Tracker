/**
 * Live Share Milestone 7C.1: the room-password verifier (password-verifier.js). PBKDF2-HMAC-SHA-256
 * over the password's exact UTF-16 code units, a fresh 16-byte salt per set, stored as
 * { salt, iterations, hash }. Tests use PASSWORD_KDF.minIterations; production uses PASSWORD_KDF.iterations.
 */
import { describe, it, expect } from 'vitest';
import { pbkdf2Sync } from 'node:crypto';
import { PASSWORD_KDF, isPasswordVerifier, createPasswordVerifier, verifyPassword } from '../../js/modules/live-share/password-verifier.js';
import { createAdmissionModel, MAX_PASSWORD_LENGTH } from '../../js/modules/live-share/admission.js';

const ITERATIONS = PASSWORD_KDF.minIterations;
const make = (password) => createPasswordVerifier(password, { iterations: ITERATIONS });
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const utf16le = (text) => {
  const out = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i++) out.writeUInt16LE(text.charCodeAt(i), 2 * i);
  return out;
};

describe('password verifier', () => {
  it('production parameters: 600,000 rounds, 16-byte salt, 32-byte hash, stored range 10k..5M', () => {
    expect(PASSWORD_KDF).toEqual({ iterations: 600000, minIterations: 10000, maxIterations: 5000000, saltBytes: 16, hashBytes: 32 });
    expect(Object.isFrozen(PASSWORD_KDF)).toBe(true);
  });

  it('derives { salt, iterations, hash } that an independent PBKDF2 agrees with', async () => {
    const v = await make('open sesame');
    expect(Object.keys(v).sort()).toEqual(['hash', 'iterations', 'salt']);
    expect(v.iterations).toBe(ITERATIONS);
    expect(isPasswordVerifier(v)).toBe(true);
    const salt = Buffer.from(v.salt, 'base64url');
    expect(salt).toHaveLength(16);
    expect(b64url(pbkdf2Sync(utf16le('open sesame'), salt, ITERATIONS, 32, 'sha256'))).toBe(v.hash);
  });

  it('accepts the exact password only: case, spaces, Unicode form and lone surrogates all count', async () => {
    const v = await make('Open Sesame');
    expect(await verifyPassword(v, 'Open Sesame')).toBe(true);
    for (const wrong of ['open sesame', 'OPEN SESAME', ' Open Sesame', 'Open Sesame ', 'Open  Sesame', 'Open Sesam', '']) {
      expect(await verifyPassword(v, wrong)).toBe(false);
    }
    // No normalization: NFC and NFD forms of "é" are different passwords.
    const nfc = await make('café');
    expect(await verifyPassword(nfc, 'café')).toBe(true);
    expect(await verifyPassword(nfc, 'café')).toBe(false);
    // Two different lone surrogates are different passwords (UTF-8 would map both to U+FFFD).
    const lone = await make('x\ud800');
    expect(await verifyPassword(lone, 'x\ud800')).toBe(true);
    expect(await verifyPassword(lone, 'x\udfff')).toBe(false);
    expect(await verifyPassword(lone, 'x�')).toBe(false);
  });

  it('uses a fresh salt every time it is set: the same password gives a different verifier', async () => {
    const a = await make('same');
    const b = await make('same');
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPassword(a, 'same')).toBe(true);
    expect(await verifyPassword(b, 'same')).toBe(true);
  });

  it('keeps no plaintext: the verifier, serialized, does not contain the password', async () => {
    for (const password of ['hunter2', 'correct horse battery staple', 'p'.repeat(MAX_PASSWORD_LENGTH)]) {
      const text = JSON.stringify(await make(password));
      expect(text).not.toContain(password);
      expect(text).not.toContain(Buffer.from(password).toString('base64url'));
    }
  });

  it('rejects a malformed stored verifier: extra or missing keys, bad encodings, lengths or rounds', async () => {
    const good = await make('pw');
    const bad = [
      null,
      'string',
      [],
      { ...good, extra: 1 },
      { salt: good.salt, hash: good.hash },
      { ...good, salt: good.salt.slice(1) },
      { ...good, salt: `${good.salt.slice(1)}+` },
      { ...good, hash: `${good.hash}A` },
      { ...good, hash: good.hash.replace(/^./, '=') },
      { ...good, iterations: PASSWORD_KDF.minIterations - 1 },
      { ...good, iterations: PASSWORD_KDF.maxIterations + 1 },
      { ...good, iterations: 10000.5 },
      { ...good, iterations: '10000' },
    ];
    for (const v of bad) {
      expect(isPasswordVerifier(v)).toBe(false);
      expect(await verifyPassword(v, 'pw')).toBe(false); // fails safely, never throws
    }
    expect(await verifyPassword(good, null)).toBe(false);
  });

  it('the product boundary is unchanged: 1..128 code units, anything else refused before deriving', async () => {
    const model = createAdmissionModel({ passwordIterations: ITERATIONS });
    for (const bad of ['', 'x'.repeat(MAX_PASSWORD_LENGTH + 1), 5, {}, undefined]) await expect(model.setPassword(bad)).rejects.toThrow('bad password');
    await model.setPassword('x'.repeat(MAX_PASSWORD_LENGTH));
    expect(model.admissionState().passwordRequired).toBe(true);
    await model.setPassword(' ');
    expect(model.admissionState().passwordRequired).toBe(true); // a single space is a valid, exact password
  });
});
