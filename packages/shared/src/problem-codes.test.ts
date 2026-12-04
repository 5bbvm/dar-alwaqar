import { describe, expect, it } from 'vitest';
import { PASSWORD_ISSUE_CODES, PROBLEM_CODES } from './problem-codes.ts';
import { ROLES } from './roles.ts';

describe('problem codes', () => {
  it('keeps the original codes first, so a code is never reordered or reused', () => {
    expect(PROBLEM_CODES.slice(0, 6)).toEqual([
      'malformed_request',
      'validation_failed',
      'not_found',
      'payload_too_large',
      'unsupported_media_type',
      'internal_error',
    ]);
    expect(new Set(PROBLEM_CODES).size).toBe(PROBLEM_CODES.length);
  });

  it('lists the password issue codes and the roles without duplicates', () => {
    expect(new Set(PASSWORD_ISSUE_CODES).size).toBe(PASSWORD_ISSUE_CODES.length);
    expect(ROLES).toEqual(['admin', 'teacher', 'parent', 'student']);
  });
});
