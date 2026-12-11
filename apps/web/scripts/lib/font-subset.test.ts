import { describe, expect, it } from 'vitest';
import { SUBSET_RANGES, subsetText } from './font-subset.ts';

describe('the font subset', () => {
  const text = subsetText(SUBSET_RANGES);

  it('keeps Western digits, the Arabic letters and the punctuation the copy uses', () => {
    for (const char of '0123456789 ابتثجحخدذرزسشصضطظعغفقكلمنهويءآأؤإئةى،؛؟«»…–—') {
      expect(text).toContain(char);
    }
  });

  it('drops the Arabic-Indic digits the UI never shows (D-013)', () => {
    expect(text).not.toContain(String.fromCharCode(0x0661));
    expect(text).not.toContain(String.fromCharCode(0x06f1));
  });

  it('rejects an inverted range', () => {
    expect(() => subsetText([[0x10, 0x01]])).toThrow('Invalid range 16-1');
  });
});
