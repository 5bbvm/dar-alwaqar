// Enrolment (T0.7b design 4.3): a passkey, then the authenticator app; both are required (D-098).
// What is left decides the step shown: the opening answer's `factors`, then each answer's
// `remaining`. Ending the step after an enrolment code may spend the code, so «إلغاء» asks first.
import { useState } from 'react';
import { FormMessage } from '../../../features/auth/form-message.tsx';
import {
  type FormError,
  genericFailure,
  throttleSeconds,
  useCountdown,
  type Wait,
  withSilentRetry,
} from '../../../features/auth/request-flow.ts';
import type { CurrentUser, EnrolProgress } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { Check, KeyRound } from '../../../ui/icons.ts';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { EnrolApp } from './enrol-app.tsx';
import type { EnrolFactor, StepApi, StepOrigin } from './step-flow.ts';
import { isDeadStep, useUnmountSignal } from './step-flow.ts';
import { StepFooter, StepFrame } from './step-frame.tsx';
import { type CredentialsApi, createPasskey } from './webauthn/ceremony.ts';

export interface EnrolProps {
  readonly api: StepApi;
  readonly remaining: readonly EnrolFactor[];
  readonly origin: StepOrigin;
  readonly credentials: CredentialsApi | undefined;
  /** A touch device, where the QR code cannot be scanned from this screen: offer the app link. */
  readonly touch: boolean;
  readonly wait: Wait;
  readonly onComplete: (user: CurrentUser, codes: readonly string[]) => void;
  readonly onDead: () => void;
  readonly onCancel: () => void;
}

const ORDER: readonly EnrolFactor[] = ['passkey', 'totp'];

export function Enrol({
  api,
  remaining: initial,
  origin,
  credentials,
  touch,
  wait,
  onComplete,
  onDead,
  onCancel,
}: EnrolProps) {
  const [remaining, setRemaining] = useState<readonly EnrolFactor[]>(initial);
  const [status, setStatus] = useState<string | undefined>();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // The browser claimed a passkey of this step is already registered here (a lost answer). The claim
  // is believed once, and only while the app is still owed: its confirmation then settles it. A
  // passkey still owed after that refutes the claim, so a second claim is an error, never a loop
  // that would stage a new app secret over the confirmed one (P2 review).
  const [claimedStaged, setClaimedStaged] = useState(false);
  const intro = origin === 'login' ? strings.mfa.enrolIntroFirst : strings.mfa.enrolIntroAfterCode;

  const progress = (data: EnrolProgress, done: EnrolFactor): void => {
    if (data.stage === 'complete') {
      onComplete(data.user, data.recoveryCodes);
      return;
    }
    setRemaining(data.remaining);
    if (done === 'passkey' && !data.remaining.includes('passkey')) {
      setStatus(strings.mfa.passkeyCreated);
    }
  };

  const cancel = (): void => {
    if (origin === 'code-recovering') setConfirmingCancel(true);
    else onCancel();
  };

  // The confirmation is a small sheet (design 4.3): it takes focus, and closing it keeps enrolling.
  const footer = (
    <>
      <StepFooter>
        <Button variant="quiet" onClick={cancel}>
          {strings.mfa.cancel}
        </Button>
      </StepFooter>
      {confirmingCancel ? (
        <Sheet title={strings.mfa.cancelEnrol} onClose={() => setConfirmingCancel(false)}>
          <p>{strings.mfa.cancelEnrolPrompt}</p>
          <div className="flex flex-col gap-2">
            <Button
              block
              variant="danger"
              onClick={() => {
                setConfirmingCancel(false);
                onCancel();
              }}
            >
              {strings.mfa.cancelEnrol}
            </Button>
            <Button block variant="secondary" onClick={() => setConfirmingCancel(false)}>
              {strings.mfa.keepEnrolling}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </>
  );

  if (credentials === undefined) {
    // Both factors are required, so a browser without passkeys cannot enrol at all.
    return (
      <StepFrame title={strings.mfa.enrolTitle}>
        <InlineAlert tone="error">{strings.mfa.enrolNoPasskeys}</InlineAlert>
        {footer}
      </StepFrame>
    );
  }

  // The app step shows only while the app is owed, so its secret is never staged again needlessly.
  const current: EnrolFactor =
    remaining.includes('totp') && !remaining.includes('passkey') ? 'totp' : 'passkey';
  const mayClaimStaged = remaining.includes('totp') && !claimedStaged;

  return (
    <StepFrame title={strings.mfa.enrolTitle} intro={intro}>
      <StepIndicator current={current} remaining={remaining} />
      <p role="status" className="text-sm text-primary empty:hidden">
        {status}
      </p>
      {current === 'passkey' ? (
        <EnrolPasskey
          api={api}
          credentials={credentials}
          wait={wait}
          onDone={(data) => progress(data, 'passkey')}
          onStaged={
            mayClaimStaged
              ? () => {
                  // If it was not in fact staged, the app's confirmation answers `remaining: [passkey]`.
                  setClaimedStaged(true);
                  setRemaining(remaining.filter((factor) => factor !== 'passkey'));
                  setStatus(strings.mfa.passkeyRegisteredHere);
                }
              : undefined
          }
          onDead={onDead}
        />
      ) : (
        <EnrolApp
          api={api}
          touch={touch}
          wait={wait}
          onDone={(data) => progress(data, 'totp')}
          onDead={onDead}
        />
      )}
      {footer}
    </StepFrame>
  );
}

function StepIndicator({
  current,
  remaining,
}: {
  readonly current: EnrolFactor;
  readonly remaining: readonly EnrolFactor[];
}) {
  return (
    <ol aria-label={strings.mfa.stepsLabel} className="flex gap-5 text-sm text-ink-muted">
      {ORDER.map((factor, index) => {
        const done = !remaining.includes(factor);
        const active = factor === current;
        return (
          <li
            key={factor}
            aria-current={active ? 'step' : undefined}
            className={`flex items-center gap-2 ${active ? 'font-semibold text-ink' : ''} ${done ? 'text-primary' : ''}`}
          >
            <span
              aria-hidden="true"
              className={`inline-flex size-6 items-center justify-center rounded-full border-2 text-xs font-bold ${
                done
                  ? 'border-primary bg-primary text-primary-ink'
                  : active
                    ? 'border-accent bg-surface-raised text-ink'
                    : 'border-line-strong'
              }`}
            >
              {done ? <Icon icon={Check} size={14} /> : index + 1}
            </span>
            <span className="sr-only">{strings.mfa.stepOf(index + 1)}</span>
            {factor === 'passkey' ? strings.mfa.stepPasskey : strings.mfa.stepApp}
            {done ? <span className="sr-only">{strings.mfa.stepDone}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

function EnrolPasskey({
  api,
  credentials,
  wait,
  onDone,
  onStaged,
  onDead,
}: {
  readonly api: Pick<StepApi, 'enrolPasskeyOptions' | 'enrolPasskey'>;
  readonly credentials: CredentialsApi;
  readonly wait: Wait;
  readonly onDone: (data: EnrolProgress) => void;
  /** Undefined: a registered-here answer is not believed, and shows the creation error. */
  readonly onStaged: (() => void) | undefined;
  readonly onDead: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const countdown = useCountdown();
  const signal = useUnmountSignal();

  const fail = (failure: Parameters<typeof isDeadStep>[0]): void => {
    if (isDeadStep(failure)) {
      onDead();
      return;
    }
    if (failure.kind === 'problem' && failure.code === 'invalid_credentials') {
      setError({ kind: 'message', text: strings.mfa.passkeyCreateFailed });
      return;
    }
    const generic = genericFailure(failure);
    if (generic?.kind === 'throttled') countdown.start(throttleSeconds(failure));
    setError(generic);
  };

  const create = async (): Promise<void> => {
    if (busy || countdown.remaining > 0) return;
    setBusy(true);
    setError(null);
    countdown.reset();
    // Fresh options every attempt: the server spends each challenge on use.
    const options = await withSilentRetry(api.enrolPasskeyOptions, wait);
    if (!options.ok) {
      setBusy(false);
      fail(options.failure);
      return;
    }
    const ceremony = await createPasskey(credentials, options.data, signal());
    if (!ceremony.ok) {
      setBusy(false);
      if (ceremony.reason === 'exists' && onStaged !== undefined) onStaged();
      else {
        setError({
          kind: 'message',
          text:
            ceremony.reason === 'cancelled'
              ? strings.mfa.passkeyCreateCancelled
              : strings.mfa.passkeyCreateFailed,
        });
      }
      return;
    }
    const result = await withSilentRetry(() => api.enrolPasskey(ceremony.value), wait);
    setBusy(false);
    if (result.ok) onDone(result.data);
    else fail(result.failure);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-card border border-line bg-surface-raised p-3">
        <span className="text-primary">
          <Icon icon={KeyRound} size={28} />
        </span>
        <p>{strings.mfa.passkeyExplain}</p>
      </div>
      <FormMessage error={error} remaining={countdown.remaining} over={countdown.over} />
      <Button
        block
        busy={busy}
        busyLabel={strings.mfa.confirming}
        disabled={countdown.remaining > 0}
        onClick={() => void create()}
      >
        {strings.mfa.passkeyCreate}
      </Button>
    </div>
  );
}
