import { describe, expect, it } from 'vitest';
import { problem } from '../../../testing/api.ts';
import { deadNotice, isDeadStep, isRecovering } from './step-flow.ts';
import { mfaStrings } from './strings.ts';

const failure = (status: number, code: string) => {
  const result = problem(status, code);
  if (result.ok) throw new Error('unreachable');
  return result.failure;
};

describe('the step flow', () => {
  it('treats a missing (401) or wrong-kind (403) step as dead, and nothing else', () => {
    expect(isDeadStep(failure(401, 'unauthenticated'))).toBe(true);
    expect(isDeadStep(failure(403, 'forbidden'))).toBe(true);
    expect(isDeadStep(failure(401, 'invalid_credentials'))).toBe(false);
    expect(isDeadStep(failure(429, 'rate_limited'))).toBe(false);
    expect(isDeadStep({ kind: 'network' })).toBe(false);
  });

  it('warns about a spent enrolment code only when one may have been spent', () => {
    expect(deadNotice('code-recovering')).toBe(mfaStrings.deadEnrolment);
    expect(deadNotice('login')).toBe(mfaStrings.dead);
    expect(deadNotice('code-active')).toBe(mfaStrings.dead);
  });

  it('recognises phase recovering by a code-only offer', () => {
    expect(isRecovering(['code'])).toBe(true);
    expect(isRecovering(['passkey', 'totp', 'code'])).toBe(false);
    expect(isRecovering([])).toBe(false);
  });
});
