/**
 * Live Share Milestone 7C.1: the session host's seat-credential verifier.
 *
 * A seat credential (admission.js) is a 256-bit random capability. The host needs the raw value only
 * twice: when it is generated and when it is sent to the player in join-result. After that the host
 * keeps only its verifier, SHA-256 of the credential text as 64 lowercase hex characters, and checks a
 * presented credential by hashing it the same way. With 256 bits of entropy no salt or slow KDF is
 * needed: nothing about a random capability is guessable from its hash. The verifier is what a host
 * recovery record may hold (7C.2); the raw credential never is.
 *
 * WebCrypto (crypto.subtle) is asynchronous, so hashing happens before the admission decision
 * (admission.js prepareAdmission), never inside it.
 */

export const CREDENTIAL_BYTES = 32;
export const CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const CREDENTIAL_VERIFIER_PATTERN = /^[0-9a-f]{64}$/;

export const isCredential = (v) => typeof v === 'string' && CREDENTIAL_PATTERN.test(v);
export const isCredentialVerifier = (v) => typeof v === 'string' && CREDENTIAL_VERIFIER_PATTERN.test(v);

/** A fresh seat-session credential: 256 random bits, base64url (43 characters). */
export function generateCredential(cryptoObj = globalThis.crypto) {
  const bytes = new Uint8Array(CREDENTIAL_BYTES);
  cryptoObj.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of the credential's text, as lowercase hex. Rejects anything that isn't a credential. */
export async function credentialVerifier(credential, cryptoObj = globalThis.crypto) {
  if (!isCredential(credential)) throw new Error('not a credential');
  const digest = new Uint8Array(await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(credential)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new credential and its verifier: the raw value goes to the player, the verifier stays. */
export async function issueCredential(cryptoObj = globalThis.crypto) {
  const credential = generateCredential(cryptoObj);
  return { credential, verifier: await credentialVerifier(credential, cryptoObj) };
}

// Same result for equal strings; the time doesn't depend on where they first differ.
export function sameString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** Whether two verifiers are the same (both must be well-formed). */
export function sameVerifier(a, b) {
  return isCredentialVerifier(a) && isCredentialVerifier(b) && sameString(a, b);
}
