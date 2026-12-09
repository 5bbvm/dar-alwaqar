import { PASSWORD_ISSUE_CODES, PROBLEM_CODES } from '@dar-alwaqar/shared';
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

  it('holds Western digits only, and no Latin text', () => {
    for (const text of leaves(strings)) {
      expect(text).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
      expect(text).not.toMatch(/[A-Za-z]/);
    }
  });
});
