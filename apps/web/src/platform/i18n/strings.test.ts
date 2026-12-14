import {
  DIGIT_RUN_LENGTH,
  LOGIN_CODE_LENGTH,
  PASSWORD_ISSUE_CODES,
  PASSWORD_LIMITS,
  PROBLEM_CODES,
} from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import {
  asPasswordIssueCode,
  asProblemCode,
  passwordIssueMessage,
  problemMessage,
  strings,
} from './strings.ts';

const leaves = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Object.values(value as object).flatMap(leaves);

describe('the string catalogue', () => {
  it('maps every problem code and password issue to an Arabic string', () => {
    for (const code of PROBLEM_CODES) expect(problemMessage(code)).toMatch(/[\u0600-\u06ff]/);
    for (const code of PASSWORD_ISSUE_CODES) {
      expect(passwordIssueMessage(code)).toMatch(/[\u0600-\u06ff]/);
    }
  });

  it('throws instead of showing nothing for a code the types say cannot exist', () => {
    expect(() => problemMessage('x' as never)).toThrow('Unmapped problem code');
    expect(() => passwordIssueMessage('x' as never)).toThrow('Unmapped password issue');
  });

  it('narrows codes from the wire and never trusts an unknown one', () => {
    expect(asProblemCode('invalid_credentials')).toBe('invalid_credentials');
    expect(asProblemCode('a_newer_code')).toBeUndefined();
    expect(asProblemCode(7)).toBeUndefined();
    expect(asPasswordIssueCode('common')).toBe('common');
    expect(asPasswordIssueCode('toString')).toBeUndefined();
  });

  it('holds Western digits only, and no Latin text but product names (design V10, T0.7b 4.3)', () => {
    // Browsers, authenticator apps and «QR», named as their users see them.
    const PRODUCT_NAMES =
      /\b(Safari|Chrome|Edge|Google Authenticator|Microsoft Authenticator|QR)\b/g;
    for (const text of leaves(strings)) {
      expect(text).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
      expect(text.replace(PRODUCT_NAMES, '')).not.toMatch(/[A-Za-z]/);
    }
  });
});

describe('policy copy', () => {
  it('states the numbers the API enforces, in the plural form the copy assumes (3 to 10)', () => {
    for (const value of [LOGIN_CODE_LENGTH, PASSWORD_LIMITS.minCodePoints, DIGIT_RUN_LENGTH]) {
      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(10);
    }
    expect(strings.login.codeLength).toContain(String(LOGIN_CODE_LENGTH));
    expect(strings.passwordChange.ruleLength).toContain(String(PASSWORD_LIMITS.minCodePoints));
    expect(strings.passwordChange.ruleContext).toContain(String(DIGIT_RUN_LENGTH));
  });

  it('routes the session problems to their own screens, not to a refusal', () => {
    expect(problemMessage('password_change_required')).toBe(strings.passwordChange.intro);
    expect(problemMessage('reauth_required')).toBe(strings.passwordChange.reauthPrompt);
    expect(problemMessage('password_rejected')).toBe(strings.passwordIssues.rejected);
    expect(problemMessage('too_many_attempts')).toBe(strings.errors.tooManyAttempts);
  });
});
