// The admin second-factor step (T0.7b, D-103): the second lazy entry into roles/admin/, loaded only
// after a login answered 202, so no other role's download holds this code. It runs the flow between
// the screens: verify → (code) → enrol → recovery codes. The step lives in this component's state,
// never in the address: a reload starts over at the login form (design §3).
import { useState } from 'react';
import { sleep } from '../../../features/auth/request-flow.ts';
import type { SignInStepProps as ContractProps } from '../../../features/auth/sign-in-step.ts';
import type { CurrentUser, PendingStep } from '../../../platform/api/client.ts';
import { CodeStep } from './code-step.tsx';
import { Enrol } from './enrol.tsx';
import { RecoveryCodes } from './recovery-codes.tsx';
import { SecondStep } from './second-step.tsx';
import {
  deadNotice,
  type EnrolFactor,
  type Factor,
  isRecovering,
  type StepOrigin,
} from './step-flow.ts';
import { type CredentialsApi, passkeysSupported } from './webauthn/ceremony.ts';

export interface SignInStepProps extends ContractProps {
  /** The browser's credentials by default; tests pass a fake, or null for no passkey support. */
  readonly credentials?: CredentialsApi | null;
  /** A touch device (the QR code cannot be scanned from this screen). */
  readonly touch?: boolean;
}

type Screen =
  | { readonly kind: 'verify'; readonly factors: readonly Factor[] }
  | { readonly kind: 'code'; readonly factors: readonly Factor[] }
  | {
      readonly kind: 'enrol';
      readonly remaining: readonly EnrolFactor[];
      readonly origin: StepOrigin;
    }
  | { readonly kind: 'codes'; readonly user: CurrentUser; readonly codes: readonly string[] };

const enrolFactors = (factors: readonly Factor[]): EnrolFactor[] =>
  factors.filter((factor): factor is EnrolFactor => factor !== 'code');

function firstScreen(step: PendingStep): Screen {
  if (step.stage === 'enroll') {
    return { kind: 'enrol', remaining: enrolFactors(step.factors), origin: 'login' };
  }
  // Phase `recovering`: a code is the only way in, so its form shows at once.
  return isRecovering(step.factors)
    ? { kind: 'code', factors: step.factors }
    : { kind: 'verify', factors: step.factors };
}

/** The browser's own credentials, when it supports passkeys. */
export function browserCredentials(): CredentialsApi | undefined {
  return passkeysSupported(window) ? navigator.credentials : undefined;
}

export const isTouchDevice = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

export default function SignInStep({
  api,
  step,
  wait = sleep,
  credentials: given,
  touch: givenTouch,
  onSignedIn,
  onEnded,
  onCancel,
}: SignInStepProps) {
  const [screen, setScreen] = useState<Screen>(() => firstScreen(step));
  const [credentials] = useState(() =>
    given === undefined ? browserCredentials() : (given ?? undefined),
  );
  const [touch] = useState(() => givenTouch ?? isTouchDevice());
  // One throttle for both code screens, so going back and forth never re-enables a code early.
  const [codesUntil, setCodesUntil] = useState<number | null>(null);
  const codes = { codesUntil, onCodesThrottled: setCodesUntil };
  // Kept apart from the screen so the dead-step notice knows how enrolment was opened.
  const origin: StepOrigin = screen.kind === 'enrol' ? screen.origin : 'login';

  switch (screen.kind) {
    case 'verify':
      return (
        <SecondStep
          api={api}
          factors={screen.factors}
          credentials={credentials}
          wait={wait}
          onSignedIn={onSignedIn}
          {...codes}
          onCancel={onCancel}
          onDead={() => onEnded(deadNotice('login'))}
          onUseCode={() => setScreen({ kind: 'code', factors: screen.factors })}
        />
      );
    case 'code': {
      const recovering = isRecovering(screen.factors);
      const { factors } = screen;
      return (
        <CodeStep
          api={api}
          phase={recovering ? 'recovering' : 'active'}
          wait={wait}
          {...codes}
          onEnrol={(remaining) =>
            setScreen({
              kind: 'enrol',
              remaining,
              origin: recovering ? 'code-recovering' : 'code-active',
            })
          }
          onDead={() => onEnded(deadNotice('login'))}
          onCancel={onCancel}
          onBack={recovering ? undefined : () => setScreen({ kind: 'verify', factors })}
          passkeys={credentials !== undefined}
        />
      );
    }
    case 'enrol':
      return (
        <Enrol
          api={api}
          remaining={screen.remaining}
          origin={origin}
          credentials={credentials}
          touch={touch}
          wait={wait}
          onComplete={(user, codes) => setScreen({ kind: 'codes', user, codes })}
          onDead={() => onEnded(deadNotice(origin))}
          onCancel={onCancel}
        />
      );
    case 'codes': {
      const { user } = screen;
      return <RecoveryCodes codes={screen.codes} onContinue={() => onSignedIn(user)} />;
    }
  }
}
