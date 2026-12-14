// What the second-factor screens share (T0.7b): the API calls they make, how a dead step is
// recognised, and where an enrolment came from, which decides the dead-step notice (design §4).
import type { ApiFailure } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';

export type { StepApi, StepEvents } from '../../../features/auth/sign-in-step.ts';

export type Factor = 'totp' | 'passkey' | 'code';
export type EnrolFactor = 'totp' | 'passkey';

/**
 * How the enrolment was opened: at login (first enrolment), or by a code from a verify step in
 * phase `active` (a recovery code) or `recovering` (where an enrolment code is spent on use).
 */
export type StepOrigin = 'login' | 'code-active' | 'code-recovering';

/**
 * The step is gone: expired, ended by a sign-out, finished in another tab (401), or of the other
 * kind or already complete (403). The screens return to the login form (S-DEAD).
 */
export const isDeadStep = (failure: ApiFailure): boolean =>
  failure.kind === 'problem' &&
  (failure.code === 'unauthenticated' || failure.code === 'forbidden');

/** The notice for a dead step (design §4, S-DEAD and S-DEAD-E). */
export const deadNotice = (origin: StepOrigin): string =>
  origin === 'code-recovering' ? strings.mfa.deadEnrolment : strings.mfa.dead;

/** A verify step that offers only a code is in phase `recovering` (design 4.1 C). */
export const isRecovering = (factors: readonly Factor[]): boolean =>
  factors.length > 0 && factors.every((factor) => factor === 'code');
