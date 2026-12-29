// Random identifiers from the platform CSPRNG.
import { toBase64Url, toHex } from './encoding.ts';

/** 128-bit random lowercase hex, the form of every ID (DOMAIN, batch plan §3). */
export function randomId(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

/** A 256-bit session token as 43 base64url characters. */
export function randomToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Small letters and digits, without the ones that look alike (i, l, o, 0, 1). */
const TYPED_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * A temporary password for a printed slip: three groups of four, the hyphens included, such as
 * `ab2c-d3ef-gh4j`. About 59 random bits: far beyond guessing through the sign-in throttle, and still
 * easy to type on a phone (T1.3a).
 */
export function randomTemporaryPassword(): string {
  const limit = 256 - (256 % TYPED_ALPHABET.length);
  let text = '';
  while (text.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(24))) {
      if (byte < limit && text.length < 12) text += TYPED_ALPHABET[byte % TYPED_ALPHABET.length];
    }
  }
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8)}`;
}

/** `bytes` uniformly random from [0, 10^digits) by rejection sampling, zero-padded. */
export function randomDigits(digits: number): string {
  const range = 10 ** digits;
  const limit = Math.floor(2 ** 32 / range) * range;
  const word = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(word);
    const value = word[0] ?? 0;
    if (value < limit) return String(value % range).padStart(digits, '0');
  }
}
