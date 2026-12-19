// Decryption of an age file in memory (T0.8c, D-110, maintainer's answer E). Only the backup importer,
// an operator command on the account holder's computer, imports this file: no private key ever reaches
// Cloudflare (D-041), and no decrypted copy is written to disk. JavaScript cannot wipe the key or the
// plaintext afterwards; the command drops its references and exits.
import { Decrypter } from 'age-encryption';

/** A native age private key, classic or post-quantum hybrid; nothing else is accepted. */
const IDENTITY = /^AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]+$/;

export class AgeKeyError extends Error {
  override readonly name = 'AgeKeyError';
}

export const isAgeIdentity = (value: string): boolean => IDENTITY.test(value);

/** Decrypts `ciphertext` with `identity`. Throws on a malformed key, a wrong key or a damaged file. */
export async function decryptAge(ciphertext: Uint8Array, identity: string): Promise<Uint8Array> {
  if (!isAgeIdentity(identity)) throw new AgeKeyError('That is not an age private key.');
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return decrypter.decrypt(ciphertext);
}
