// Login codes: 8 random digits from the CSPRNG, never sequential and never reused (D-073).
import { randomDigits } from '../../../platform/crypto/tokens.ts';
import { LOGIN_CODE_LENGTH } from '../model.ts';

/** Arabic-Indic (U+0660..) and Extended Arabic-Indic (U+06F0..) digits to ASCII; NFKC leaves them. */
export function toAsciiDigits(text: string): string {
  // U+0660..0669 and U+06F0..06F9 both end in their digit's value as the low nibble.
  return text.replace(/[٠-٩۰-۹]/g, (digit) => String((digit.codePointAt(0) ?? 0) % 16));
}

/**
 * The canonical form of what a user typed: NFKC, digits mapped to ASCII, exactly 8 of them. Null
 * when it cannot be a login code. The format is public, so refusing early reveals nothing (S12).
 */
export function normaliseLoginCode(input: string): string | null {
  const code = toAsciiDigits(input.normalize('NFKC').trim());
  return new RegExp(`^[0-9]{${LOGIN_CODE_LENGTH}}$`).test(code) ? code : null;
}

const MAX_ATTEMPTS = 20;

/** A fresh code that no account holds and no erased account held. `isTaken` reads both tables. */
export async function issueLoginCode(isTaken: (code: string) => Promise<boolean>): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const code = randomDigits(LOGIN_CODE_LENGTH);
    if (!(await isTaken(code))) return code;
  }
  throw new Error('Could not find an unused login code.');
}
