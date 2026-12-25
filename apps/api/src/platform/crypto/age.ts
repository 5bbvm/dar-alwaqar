// Encryption to an age public key, post-quantum hybrid or classic (T0.8c, D-108). Only `jobs.ts` may import this file: the
// library does not fit the API Worker's bundle budget. It only encrypts: no private key ever reaches
// Cloudflare (D-041).
import { Encrypter } from 'age-encryption';

export type Encrypt = (plaintext: Uint8Array) => Promise<Uint8Array>;

export function createAgeEncryptor(recipient: string): Encrypt {
  return async (plaintext) => {
    const encrypter = new Encrypter();
    // Throws on a malformed key, so a bad configuration never writes an unreadable backup.
    encrypter.addRecipient(recipient);
    return encrypter.encrypt(plaintext);
  };
}
