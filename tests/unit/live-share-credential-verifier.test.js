/**
 * Live Share Milestone 7C.1: the seat-credential verifier (credential-verifier.js). The host keeps
 * SHA-256(credential) as 64 lowercase hex characters, never the credential itself.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  CREDENTIAL_PATTERN,
  CREDENTIAL_VERIFIER_PATTERN,
  isCredential,
  isCredentialVerifier,
  generateCredential,
  credentialVerifier,
  issueCredential,
  sameString,
  sameVerifier,
} from '../../js/modules/live-share/credential-verifier.js';

const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

describe('credential verifier', () => {
  it('is SHA-256 of the credential text, as 64 lowercase hex characters, and deterministic', async () => {
    const credential = generateCredential();
    expect(credential).toMatch(CREDENTIAL_PATTERN);
    const verifier = await credentialVerifier(credential);
    expect(verifier).toMatch(CREDENTIAL_VERIFIER_PATTERN);
    expect(verifier).toBe(sha256Hex(credential)); // an independent implementation agrees
    expect(await credentialVerifier(credential)).toBe(verifier);
    expect(isCredentialVerifier(verifier)).toBe(true);
  });

  it('matches the same credential only: a different one, even one character off, does not', async () => {
    const a = generateCredential();
    const b = generateCredential();
    const va = await credentialVerifier(a);
    expect(sameVerifier(va, await credentialVerifier(a))).toBe(true);
    expect(sameVerifier(va, await credentialVerifier(b))).toBe(false);
    const flipped = (a[0] === 'A' ? 'B' : 'A') + a.slice(1);
    expect(sameVerifier(va, await credentialVerifier(flipped))).toBe(false);
  });

  it('refuses anything that is not a credential, before hashing it', async () => {
    for (const bad of ['', 'short', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}+`, `${'A'.repeat(42)}=`, null, undefined, 42, {}, ['A'.repeat(43)]]) {
      expect(isCredential(bad)).toBe(false);
      await expect(credentialVerifier(bad)).rejects.toThrow('not a credential');
    }
  });

  it('validates the stored encoding strictly: exactly 64 lowercase hex characters', () => {
    const good = 'a'.repeat(64);
    expect(isCredentialVerifier(good)).toBe(true);
    for (const bad of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), `${'a'.repeat(63)}g`, '', null, 64, { v: good }]) {
      expect(isCredentialVerifier(bad)).toBe(false);
      expect(sameVerifier(bad, bad)).toBe(false); // malformed never compares equal, even to itself
    }
  });

  it('issues a fresh credential with its verifier; the verifier holds no trace of the raw value', async () => {
    const issued = await issueCredential();
    expect(Object.keys(issued).sort()).toEqual(['credential', 'verifier']);
    expect(issued.verifier).toBe(sha256Hex(issued.credential));
    expect(issued.verifier).not.toContain(issued.credential);
    const again = await issueCredential();
    expect(again.credential).not.toBe(issued.credential);
    expect(again.verifier).not.toBe(issued.verifier);
  });

  it('compares without an early exit: the same answer for any first difference, and for length', () => {
    const base = 'f'.repeat(64);
    expect(sameString(base, base)).toBe(true);
    for (const i of [0, 31, 63]) expect(sameString(base, base.slice(0, i) + '0' + base.slice(i + 1))).toBe(false);
    expect(sameString(base, base.slice(0, 63))).toBe(false);
    expect(sameString(base, null)).toBe(false);
  });
});
