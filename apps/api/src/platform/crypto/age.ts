// age encryption and decryption (T0.8c, D-108, D-110). Only `jobs.ts` and the operator
// commands' backup reader (outside the Worker, D-130) may import this file: the library does not fit the
// API Worker's bundle budget. The Worker only encrypts, to a public key: no private key ever reaches Cloudflare
// (D-041). Decryption runs on the account holder's computer, in memory (maintainer's answer E).
import { Decrypter, Encrypter, identityToRecipient } from 'age-encryption';
import { sha256Hex } from './digest.ts';

export type Encrypt = (plaintext: Uint8Array) => Promise<Uint8Array>;

/** Names a public key in a backup's manifest (D-130): the start of its SHA-256. It is not a secret. */
export const keyFingerprint = async (recipient: string): Promise<string> =>
  (await sha256Hex(recipient)).slice(0, 16);

/** The fingerprint of the public key that belongs to a private key. */
export async function identityFingerprint(identity: string): Promise<string> {
  if (!IDENTITY.test(identity)) throw new AgeKeyError('That is not an age private key.');
  try {
    return await keyFingerprint(await identityToRecipient(identity));
  } catch {
    throw new AgeKeyError('That is not an age private key.');
  }
}

export function createAgeEncryptor(recipient: string): Encrypt {
  return async (plaintext) => {
    const encrypter = new Encrypter();
    // Throws on a malformed key, so a bad configuration never writes an unreadable backup.
    encrypter.addRecipient(recipient);
    return encrypter.encrypt(plaintext);
  };
}

/** A native age private key, classic or post-quantum hybrid; nothing else is accepted. */
const IDENTITY = /^AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]+$/;

export class AgeKeyError extends Error {
  override readonly name = 'AgeKeyError';
}

/**
 * Decrypts `ciphertext` with `identity`, in memory. Throws on a malformed key, a wrong key or a damaged
 * file. JavaScript cannot wipe the key or the plaintext afterwards: the caller drops its references.
 */
export async function decryptAge(ciphertext: Uint8Array, identity: string): Promise<Uint8Array> {
  if (!IDENTITY.test(identity)) throw new AgeKeyError('That is not an age private key.');
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return decrypter.decrypt(ciphertext);
}
