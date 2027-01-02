// The texts a teacher writes about a student (T2.4): the same form and limits in the browser, which counts, and in
// the API, which decides.
export const NOTE_MAX_LENGTH = 300;
export const ASSIGNMENT_MAX_LENGTH = 200;

/**
 * What a teacher typed, in one form: NFC, only line breaks as control characters, no invisible marks (phones
 * add them around Arabic), nothing at the ends. Unicode counts a few visible Arabic signs among the marks, such as
 * the end of a verse (U+06DD): they stay. Null when nothing is left; undefined when it is refused.
 */
export function cleanText(text: string, maxLength: number): string | null | undefined {
  if (!text.isWellFormed()) return undefined;
  const clean = text
    .normalize('NFC')
    .replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n')
    .replace(/\t/g, ' ')
    .replace(/(?![\n\u0600-\u0605\u06dd\u0890\u0891\u08e2])[\p{Cc}\p{Cf}]/gu, '')
    .trim();
  if (clean.length > maxLength) return undefined;
  return clean === '' ? null : clean;
}
