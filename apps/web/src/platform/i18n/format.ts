// Digits, numbers and dates (D-013, D-091): Western digits everywhere, Levantine month names, and
// the centre's timezone.
import { LOGIN_CODE_LENGTH } from '@dar-alwaqar/shared';

export const LOCALE = 'ar-JO-u-nu-latn';
export const TIMEZONE = 'Asia/Amman';

/** Arabic-Indic (U+0660–0669) and Eastern Arabic-Indic (U+06F0–06F9) digits to 0–9. */
export function toWesternDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/**
 * A typed or pasted login code, as the API reads it (NFKC, Western digits), with every space and
 * invisible format character (direction marks, zero-width space, word joiner) removed, so a
 * pasted «1234 5678» is accepted (design V2).
 */
export function normaliseLoginCode(value: string): string {
  return toWesternDigits(value.normalize('NFKC')).replace(/[\s\p{Cf}]/gu, '');
}

export const LOGIN_CODE_PATTERN = new RegExp(`^[0-9]{${LOGIN_CODE_LENGTH}}$`);

/** Password length as the server counts it: code points after NFKC normalisation. */
export const passwordLength = (value: string): number => [...value.normalize('NFKC')].length;

const numberFormat = new Intl.NumberFormat(LOCALE);
export const formatNumber = (value: number): string => numberFormat.format(value);

const dateFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'long', timeZone: TIMEZONE });
export const formatDate = (value: Date): string => dateFormat.format(value);

/** A countdown as m:ss (shown in an LTR span, design V2). */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
