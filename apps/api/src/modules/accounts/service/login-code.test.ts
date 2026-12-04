import { describe, expect, it } from 'vitest';
import { issueLoginCode, normaliseLoginCode, toAsciiDigits } from './login-code.ts';

describe('normaliseLoginCode', () => {
  it.each([
    ['plain digits', '48271936', '48271936'],
    ['leading zeros are kept', '00048271', '00048271'],
    ['surrounding spaces', '  48271936 ', '48271936'],
    ['Arabic-Indic digits', '٤٨٢٧١٩٣٦', '48271936'],
    ['Extended Arabic-Indic digits', '۴۸۲۷۱۹۳۶', '48271936'],
    ['full-width digits (NFKC)', '４８２７１９３６', '48271936'],
    ['mixed scripts', '4٨2۷1936', '48271936'],
  ])('accepts %s', (_label, input, expected) => {
    expect(normaliseLoginCode(input)).toBe(expected);
  });

  it.each([
    ['empty', ''],
    ['seven digits', '4827193'],
    ['nine digits', '482719360'],
    ['letters', '4827193a'],
    ['an inner space', '4827 1936'],
    ['a sign', '+4827193'],
    ['a newline inside', '48271\n936'],
  ])('refuses %s', (_label, input) => {
    expect(normaliseLoginCode(input)).toBeNull();
  });
});

describe('toAsciiDigits', () => {
  it('maps both Arabic digit ranges and leaves everything else', () => {
    expect(toAsciiDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹ abc 5')).toBe('0123456789 0123456789 abc 5');
  });
});

describe('issueLoginCode', () => {
  it('returns eight digits that are not taken', async () => {
    const code = await issueLoginCode(async () => false);
    expect(code).toMatch(/^[0-9]{8}$/);
  });

  it('draws again while a code is taken, and never returns a taken one', async () => {
    const taken = new Set<string>();
    let calls = 0;
    const code = await issueLoginCode(async (candidate) => {
      calls += 1;
      if (calls < 4) {
        taken.add(candidate);
        return true;
      }
      return false;
    });
    expect(calls).toBe(4);
    expect(taken.has(code)).toBe(false);
  });

  it('gives up rather than loop forever', async () => {
    await expect(issueLoginCode(async () => true)).rejects.toThrow('unused login code');
  });

  it('is not sequential and rarely repeats', async () => {
    const codes = await Promise.all(
      Array.from({ length: 200 }, () => issueLoginCode(async () => false)),
    );
    expect(new Set(codes).size).toBeGreaterThan(195);
    expect(
      codes.filter((code, index) => Number(code) === Number(codes[index - 1] ?? -2) + 1),
    ).toEqual([]);
  });
});
