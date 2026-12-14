import { describe, expect, it } from 'vitest';
import { strings } from '../../../platform/i18n/strings.ts';
import { problem } from '../../../testing/api.ts';
import { deadNotice, isDeadStep, isRecovering } from './step-flow.ts';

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
    expect(deadNotice('code-recovering')).toBe(strings.mfa.deadEnrolment);
    expect(deadNotice('login')).toBe(strings.mfa.dead);
    expect(deadNotice('code-active')).toBe(strings.mfa.dead);
  });

  it('recognises phase recovering by a code-only offer', () => {
    expect(isRecovering(['code'])).toBe(true);
    expect(isRecovering(['passkey', 'totp', 'code'])).toBe(false);
    expect(isRecovering([])).toBe(false);
  });
});
