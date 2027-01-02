import { describe, expect, it } from 'vitest';
import { cleanText } from './teacher-text.ts';

describe('a text in its stored form', () => {
  it('keeps line breaks and drops what is invisible', () => {
    expect(cleanText('  one\r\ntwo\u2028three\tfour\u0000\u202e\u200f  ', 300)).toBe(
      'one\ntwo\nthree four',
    );
    // The sign at the end of a verse is visible, whatever its category.
    expect(cleanText('من \u06dd\u200f5', 300)).toBe('من \u06dd5');
    expect(cleanText('\u200f \n', 300)).toBeNull();
    expect(cleanText('x\ud800', 300)).toBeUndefined();
    // Measured after it is cleaned.
    expect(cleanText(` ${'x'.repeat(5)} `, 5)).toBe('xxxxx');
    expect(cleanText('x'.repeat(6), 5)).toBeUndefined();
  });
});
