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

const dayMonthFormat = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'long',
  timeZone: TIMEZONE,
});
/** A date without its year, for one whose year follows. */
export const formatDayMonth = (value: Date): string => dayMonthFormat.format(value);

const weekdayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', timeZone: TIMEZONE });
export const formatWeekday = (value: Date): string => weekdayFormat.format(value);

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  timeStyle: 'short',
  hourCycle: 'h23',
  timeZone: TIMEZONE,
});
/** The 24-hour time in the centre's timezone, e.g. 09:14. */
export const formatTime = (value: Date): string => timeFormat.format(value);

const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: 'short',
  timeStyle: 'short',
  hourCycle: 'h23',
  timeZone: TIMEZONE,
});
/**
 * A date and a 24-hour time in the centre's timezone, e.g. 11/12/2026، 09:14, where Intl also puts
 * a direction mark (U+200F, invisible) after each slash (T0.7b 4.6).
 */
export const formatDateTime = (value: Date): string => dateTimeFormat.format(value);

/** A countdown as m:ss, or h:mm:ss from one hour (shown in an LTR span, design V2; T0.7b). */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const pad = (value: number): string => String(value).padStart(2, '0');
  if (seconds >= 3600) {
    return `${Math.floor(seconds / 3600)}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
  }
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
}

/**
 * A name inside a sentence, isolated from it (U+2068 FIRST STRONG ISOLATE … U+2069 POP DIRECTIONAL
 * ISOLATE), as `<bdi>` isolates an element: a Latin or mixed name never reorders the Arabic around
 * it (T0.7b, P3 review).
 */
export const isolate = (name: string): string => `\u2068${name}\u2069`;
