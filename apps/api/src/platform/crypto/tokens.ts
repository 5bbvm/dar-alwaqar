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
