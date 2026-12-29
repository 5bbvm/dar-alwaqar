// The second-factor gate: the mfa module's implementation of accounts' `SecondFactorGate` port
// (T0.5b, design §1.2, R1, R5 S1). It decides which step a correct admin password opens and returns
// the statements for accounts' login batch; it runs nothing that writes.
//
// - `active`: `verify`, with the confirmed factors and, while unused ones remain, a recovery code.
// - `recovering` (after a recovery or a peer reset): `verify` with a code only, while one is usable.
// - `awaiting_first_enrolment` (written by the maintenance commands only) with the forced password
//   change still owed: `enroll`, both factors to set up.
// - anything else, including no MFA state at all or a step nothing could complete: refused
//   (`mfa_grant_required`), never `enroll`.
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { randomToken } from '../../../platform/crypto/tokens.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import type {
  SecondFactor,
  SecondFactorBeginInput,
  SecondFactorGate,
  SecondFactorStart,
} from '../../accounts/index.ts';
import { type MfaPhase, PENDING_LIFETIME_MS } from '../model.ts';
import type { GateState } from '../repository.ts';
import { newEnrolmentCode } from './codes.ts';
import { createMfaContext } from './context.ts';

type Decision =
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'open';
      readonly stage: 'verify' | 'enroll';
      readonly factors: readonly SecondFactor[];
      readonly phase: MfaPhase;
    };

/** Which step a correct password opens, from the MFA state read. Pure, so every branch is tested. */
export function decideStep(state: GateState | null, mustChangePassword: boolean): Decision {
  if (state === null) return { kind: 'refused' };
  switch (state.phase) {
    case 'active': {
      const factors: SecondFactor[] = [];
      if (state.totp > 0) factors.push('totp');
      if (state.passkeys > 0) factors.push('passkey');
      if (state.recoveryCodes > 0) factors.push('code');
      // A step nothing can complete is not opened: fail closed.
      if (factors.length === 0) return { kind: 'refused' };
      return { kind: 'open', stage: 'verify', factors, phase: 'active' };
    }
    case 'recovering':
      return state.recoveryCodes + state.enrolmentCodes > 0
        ? { kind: 'open', stage: 'verify', factors: ['code'], phase: 'recovering' }
        : { kind: 'refused' };
    case 'awaiting_first_enrolment':
      return mustChangePassword
        ? {
            kind: 'open',
            stage: 'enroll',
            factors: ['totp', 'passkey'],
            phase: 'awaiting_first_enrolment',
          }
        : { kind: 'refused' };
  }
}

export function createSecondFactorGate(deps: AppDeps): SecondFactorGate {
  const context = createMfaContext(deps);
  const { repo } = context;
  return {
    async begin(input: SecondFactorBeginInput): Promise<SecondFactorStart> {
      const decision = decideStep(
        await repo.readGateState(input.personId, input.now),
        input.mustChangePassword,
      );
      if (decision.kind === 'refused') return decision;
      const token = randomToken();
      const lifetime = PENDING_LIFETIME_MS[decision.stage];
      const opened = repo.openPending(
        {
          idHash: await sha256Hex(token),
          personId: input.personId,
          purpose: decision.stage,
          createdAt: input.now,
          expiresAt: input.now + lifetime,
        },
        decision.phase,
        input.onlyIf,
      );
      const presented =
        input.presentedPendingToken === null
          ? []
          : [repo.endPending(await sha256Hex(input.presentedPendingToken))];
      return {
        kind: 'pending',
        stage: decision.stage,
        factors: decision.factors,
        token,
        maxAgeSeconds: Math.floor(lifetime / 1000),
        statements: [...presented, ...opened.statements],
        guarded: opened.guarded,
      };
    },
    endPending: async (token) => repo.endPending(await sha256Hex(token)),
    revokeAllPending: (personId) => repo.revokeAllPending(personId),
    async grantEnrolment(personId, now) {
      const { plain, row, expiresAt } = await newEnrolmentCode(context, personId, now);
      return {
        enrolmentCode: plain,
        expiresAt,
        statements: repo.resetToRecovery(personId, row, now, expiresAt),
      };
    },
    removeAll: (personId) => repo.eraseAll(personId),
    notActive: (personId) => repo.notActive(personId),
    activeAmong: async (personIds) => new Set(await repo.activeAmong(personIds)),
  };
}
