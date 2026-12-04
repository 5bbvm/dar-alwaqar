// The password policy (D-074): NFKC, length counted in code points (8 to 128), no composition
// rules. A password is also refused when it is on the breached-password list (D-076), or when it
// contains the account's own login code, a part of the person's name, the center's name, or a run
// of identical or sequential digits. The input is already normalised (see `normalisePassword`).
import type { PasswordIssueCode } from '@dar-alwaqar/shared';
import { blocklistKey } from '../../../platform/crypto/digest.ts';
import {
  CENTER_NAME_TERMS,
  DIGIT_RUN_LENGTH,
  NAME_PART_MIN_LETTERS,
  PASSWORD_LIMITS,
} from '../model.ts';
import { toAsciiDigits } from './login-code.ts';

export interface PolicyContext {
  readonly loginCode: string;
  /** The person's name; null once erased. */
  readonly fullName: string | null;
}

/** Lower-case, Arabic digits as ASCII, and nothing but letters and digits left for center names. */
const compact = (text: string): string => text.toLowerCase().replace(/[\s_\-.]+/g, '');

const codePointLength = (text: string): number => [...text].length;

/** Whether the digits of `text` contain `DIGIT_RUN_LENGTH` identical or consecutive digits in a row. */
export function hasDigitRun(text: string): boolean {
  const runs = toAsciiDigits(text).match(/[0-9]+/g) ?? [];
  return runs.some((run) => {
    for (let start = 0; start + DIGIT_RUN_LENGTH <= run.length; start += 1) {
      const window = [...run.slice(start, start + DIGIT_RUN_LENGTH)].map(Number);
      const steps = window.slice(1).map((digit, index) => digit - (window[index] ?? 0));
      if (steps.every((step) => step === steps[0] && Math.abs(step) <= 1)) return true;
    }
    return false;
  });
}

/** The parts of a name that are long enough to matter, as lower-case letters. */
export function nameParts(fullName: string | null): string[] {
  if (fullName === null) return [];
  return fullName
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((part) => codePointLength(part) >= NAME_PART_MIN_LETTERS);
}

export function containsContext(password: string, context: PolicyContext): boolean {
  const lower = toAsciiDigits(password).toLowerCase();
  const squeezed = compact(lower);
  return (
    lower.includes(context.loginCode) ||
    nameParts(context.fullName).some((part) => lower.includes(part)) ||
    CENTER_NAME_TERMS.some((term) => squeezed.includes(compact(term))) ||
    hasDigitRun(password)
  );
}

/**
 * Every reason the password is refused, in a fixed order; empty means acceptable. `isBlocked` looks
 * a blocklist key up in the database; it is skipped for a password that is already the wrong length.
 */
export async function checkPassword(
  password: string,
  context: PolicyContext,
  isBlocked: (key: string) => Promise<boolean>,
): Promise<PasswordIssueCode[]> {
  const length = codePointLength(password);
  const issues: PasswordIssueCode[] = [];
  if (length < PASSWORD_LIMITS.minCodePoints) issues.push('too_short');
  if (length > PASSWORD_LIMITS.maxCodePoints) issues.push('too_long');
  if (issues.length === 0 && (await isBlocked(await blocklistKey(password)))) issues.push('common');
  if (containsContext(password, context)) issues.push('contains_context');
  return issues;
}
