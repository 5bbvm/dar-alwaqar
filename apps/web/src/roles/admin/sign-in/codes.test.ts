import { describe, expect, it } from 'vitest';
import {
  grouped,
  isAppCode,
  normaliseAppCode,
  normaliseRecoveryCode,
  RECOVERY_CODE_LENGTH,
  spelled,
} from './codes.ts';

describe('app codes', () => {
  it('reads any digit script and drops spaces and invisible marks', () => {
    expect(normaliseAppCode('١٢٣ ٤٥٦')).toBe('123456');
    expect(normaliseAppCode('۱۲۳۴۵۶')).toBe('123456');
    expect(normaliseAppCode('12\u200f34\u200b56')).toBe('123456');
    expect(normaliseAppCode('１２３４５６')).toBe('123456');
  });

  it('accepts exactly six Western digits', () => {
    expect(isAppCode('123456')).toBe(true);
    expect(isAppCode('12345')).toBe(false);
    expect(isAppCode('1234567')).toBe(false);
    expect(isAppCode('12345a')).toBe(false);
  });
});

describe('recovery and enrolment codes', () => {
  it('normalises as the server does: case, separators and look-alikes', () => {
    expect(normaliseRecoveryCode('abcd-efgh ijkl mnop')).toBe('ABCDEFGH1JK1MN0P');
    expect(normaliseRecoveryCode('oO iI lL')).toBe('001111');
    expect(normaliseRecoveryCode('٠١٢')).toBe('012');
    expect(normaliseRecoveryCode('A\u200eB')).toBe('AB');
  });

  it('expects 26 characters, the server length', () => {
    expect(RECOVERY_CODE_LENGTH).toBe(26);
  });
});

describe('display helpers', () => {
  it('spells a code one character at a time and groups a secret in fours', () => {
    expect(spelled('AB12')).toBe('A B 1 2');
    expect(grouped('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
    expect(grouped('')).toBe('');
  });
});
