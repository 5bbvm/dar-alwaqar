import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  formatDate,
  formatDateTime,
  formatNumber,
  formatWeekday,
  isolate,
  LOGIN_CODE_PATTERN,
  normaliseLoginCode,
  passwordLength,
  toWesternDigits,
} from './format.ts';

describe('digits and formats', () => {
  it('turns both Arabic-Indic digit sets into 0–9', () => {
    expect(
      toWesternDigits(
        '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669 \u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9',
      ),
    ).toBe('0123456789 0123456789');
  });

  it.each([
    ['1234 5678', '12345678'],
    ['\u0661\u0662\u0663\u0664 \u0665\u0666\u0667\u0668', '12345678'],
    ['\u200f1234\u00a05678\n', '12345678'],
    ['\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18', '12345678'],
    ['1234-5678', '1234-5678'],
  ])('normalises the login code %j', (input, expected) => {
    expect(normaliseLoginCode(input)).toBe(expected);
  });

  it('checks the code format on submit only', () => {
    expect(LOGIN_CODE_PATTERN.test('12345678')).toBe(true);
    expect(LOGIN_CODE_PATTERN.test('1234567')).toBe(false);
    expect(LOGIN_CODE_PATTERN.test('1234-5678')).toBe(false);
  });

  it('counts password length in code points after NFKC, like the server', () => {
    expect(passwordLength('ab😀')).toBe(3);
    expect(passwordLength('ﷺ')).toBeGreaterThan(1);
  });

  it('formats with Western digits in the centre timezone', () => {
    expect(formatNumber(1234)).toMatch(/^1.?234$/);
    // 2026-12-09T22:30Z is already 10 December in Amman (UTC+3).
    const date = formatDate(new Date('2026-12-09T22:30:00Z'));
    expect(date).toContain('10');
    expect(date).toContain('2026');
    expect(date).not.toMatch(/[\u0660-\u0669]/);
  });

  it('formats a date and a 24-hour time in the centre timezone (T0.7b)', () => {
    // 06:14Z is 09:14 in Amman; the afternoon stays on a 24-hour clock.
    const morning = formatDateTime(new Date('2026-12-11T06:14:00Z'));
    expect(morning).toContain('11');
    expect(morning).toContain('12');
    expect(morning).toContain('2026');
    expect(morning).toContain('09:14');
    expect(formatDateTime(new Date('2026-12-11T14:05:00Z'))).toContain('17:05');
    expect(morning).not.toMatch(/[\u0660-\u0669]/);
  });

  it('formats a countdown as m:ss and never below zero', () => {
    expect(formatCountdown(240)).toBe('4:00');
    expect(formatCountdown(65.2)).toBe('1:06');
    expect(formatCountdown(-3)).toBe('0:00');
    // An hour or more (the step's longest throttle, T0.7b).
    expect(formatCountdown(3600)).toBe('1:00:00');
    expect(formatCountdown(3599)).toBe('59:59');
    expect(formatCountdown(3725)).toBe('1:02:05');
  });
});

describe('normaliseLoginCode: invisible format characters', () => {
  it.each(['200B', '061C', '202B', '2060'])('removes U+%s', (hex) => {
    const mark = String.fromCodePoint(Number.parseInt(hex, 16));
    expect(normaliseLoginCode(`1234${mark}5678`)).toBe('12345678');
  });
});

it('names the seven days as the schedules do', () => {
  const week = Array.from({ length: 7 }, (_, day) => new Date(Date.UTC(2027, 0, 3 + day, 9)));
  expect(week.map(formatWeekday)).toEqual([
    'الأحد',
    'الاثنين',
    'الثلاثاء',
    'الأربعاء',
    'الخميس',
    'الجمعة',
    'السبت',
  ]);
});

describe('isolate', () => {
  it('wraps a name in a first-strong isolate, written as escapes so no hidden character sits in source', () => {
    expect(isolate('word')).toBe('\u2068word\u2069');
    expect(isolate('word')).toHaveLength(6);
  });
});
