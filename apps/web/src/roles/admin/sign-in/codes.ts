// Typed codes, read the way the server reads them (T0.5b): an app code is 6 digits in any digit
// script; a recovery or enrolment code is 26 Crockford base32 characters, case-free, with spaces
// and hyphens ignored and the look-alikes O→0 and I/L→1 (design 4.1 B1, 4.2).
import { toWesternDigits } from '../../../platform/i18n/format.ts';

export const APP_CODE_LENGTH = 6;
export const RECOVERY_CODE_LENGTH = 26;

/** An app code as typed: Western digits, without spaces or invisible marks. */
export function normaliseAppCode(value: string): string {
  return toWesternDigits(value.normalize('NFKC')).replace(/[\s\p{Cf}]/gu, '');
}

export const isAppCode = (value: string): boolean => /^[0-9]{6}$/.test(value);

/** A recovery or enrolment code, normalised as the server does before comparing. */
export function normaliseRecoveryCode(value: string): string {
  return toWesternDigits(value.normalize('NFKC'))
    .toUpperCase()
    .replace(/[\s\p{Cf}-]/gu, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

/** A code split for reading aloud, one character at a time (design §6). */
export const spelled = (code: string): string => [...code].join(' ');

/** The TOTP secret in groups of four, for typing by hand (design 4.3). */
export const grouped = (secret: string): string => secret.match(/.{1,4}/g)?.join(' ') ?? '';
