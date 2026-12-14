// TOTP codes for the end-to-end tests (RFC 6238 as the API checks them: HMAC-SHA-1, 6 digits,
// 30-second steps), computed from the secret the enrolment screen shows. The API accepts a step
// only once and only later than the last one used, so the helper remembers the last step it sent
// per secret and moves to the next one, waiting only when the next one is not yet in the window.
import { createHmac } from 'node:crypto';

const PERIOD_MS = 30_000;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(secret: string): Buffer {
  let bits = '';
  for (const char of secret.replace(/[\s=]/g, '').toUpperCase()) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) throw new Error('not a base32 secret');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((byte) => Number.parseInt(byte, 2)));
}

/** The code for one step (RFC 4226 dynamic truncation). */
export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  const value = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(value).padStart(6, '0');
}

const lastUsed = new Map<string, number>();

/**
 * A code the API will accept now: the earliest step from the current one after the last one this
 * run sent. Never the previous step: one picked late in its period would reach the server outside
 * its window (t-1..t+1). The current step and the next stay valid for at least a whole period.
 */
export async function nextTotp(secret: string): Promise<string> {
  for (;;) {
    const now = Math.floor(Date.now() / PERIOD_MS);
    const step = Math.max(now, (lastUsed.get(secret) ?? -1) + 1);
    if (step <= now + 1) {
      lastUsed.set(secret, step);
      return totpAt(secret, step);
    }
    await new Promise((resolve) => setTimeout(resolve, (now + 1) * PERIOD_MS - Date.now() + 250));
  }
}

/** A six-digit code that matches none of the window's steps, for the wrong-code case. */
export function wrongTotp(secret: string): string {
  const now = Math.floor(Date.now() / PERIOD_MS);
  const taken = new Set([now - 1, now, now + 1, now + 2].map((step) => totpAt(secret, step)));
  for (let value = 0; ; value += 1) {
    const code = String(value).padStart(6, '0');
    if (!taken.has(code)) return code;
  }
}
