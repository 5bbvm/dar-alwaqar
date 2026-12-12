// HOTP (RFC 4226) and TOTP (RFC 6238) on WebCrypto, HMAC-SHA-1, 6 digits, 30-second steps. The check
// computes every candidate in the window and compares each in constant time, so the work does not
// depend on which step (if any) matched. A match is accepted only for a step later than the last one
// used, which the caller enforces again in the database (replay guard, design §1.3).
import { timingSafeEqualText } from './compare.ts';

export const TOTP = {
  digits: 6,
  periodSeconds: 30,
  /** Steps accepted either side of now: t-1, t, t+1. */
  window: 1,
  /** RFC 4226 recommends at least 128 bits; 160 bits matches the HMAC-SHA-1 block use. */
  secretBytes: 20,
} as const;

const CODE_FORMAT = /^[0-9]{6}$/;

function importSecret(secret: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    secret as Uint8Array<ArrayBuffer>,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
}

async function hotpWithKey(key: CryptoKey, counter: number, digits: number): Promise<string> {
  const message = new Uint8Array(8);
  const view = new DataView(message.buffer);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** RFC 4226 HOTP. `digits` is 6 for TOTP here; 8 is supported for the RFC test vectors. */
export async function hotp(secret: Uint8Array, counter: number, digits: number = TOTP.digits) {
  return hotpWithKey(await importSecret(secret), counter, digits);
}

/** The TOTP step for a time in epoch milliseconds. */
export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP.periodSeconds);

/**
 * Checks a code against steps t-1, t and t+1. Returns the latest matching step that is greater than
 * `lastUsedStep`, or null. Every candidate is always computed and compared.
 */
export async function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs: number,
  lastUsedStep: number,
): Promise<number | null> {
  const wellFormed = CODE_FORMAT.test(code);
  const key = await importSecret(secret);
  const now = totpStep(nowMs);
  let matched: number | null = null;
  for (let delta = -TOTP.window; delta <= TOTP.window; delta += 1) {
    const step = now + delta;
    const candidate = await hotpWithKey(key, step, TOTP.digits);
    const equal = timingSafeEqualText(candidate, wellFormed ? code : '------');
    if (equal && step > lastUsedStep) matched = step;
  }
  return wellFormed ? matched : null;
}

/** A new random TOTP secret. */
export function newTotpSecret(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(TOTP.secretBytes));
}

/**
 * A typed TOTP code in the form `verifyTotp` checks: spaces removed, and Arabic-Indic (U+0660–U+0669)
 * or Eastern Arabic-Indic (U+06F0–U+06F9) digits read as 0–9, since an Arabic keyboard may type
 * them. Null unless exactly six digits remain.
 */
export function normaliseTotpCode(value: string): string | null {
  let out = '';
  for (const char of value.replaceAll(/\s/g, '')) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x30 && code <= 0x39) out += char;
    else if (code >= 0x660 && code <= 0x669) out += String(code - 0x660);
    else if (code >= 0x6f0 && code <= 0x6f9) out += String(code - 0x6f0);
    else return null;
  }
  return CODE_FORMAT.test(out) ? out : null;
}
