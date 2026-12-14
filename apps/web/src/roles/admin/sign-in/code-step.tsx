// A recovery or enrolment code (T0.7b design 4.2). The wording follows the phase: in `active` only a
// recovery code is accepted; in `recovering` an enrolment code too, which is spent on use, so the
// screen warns about the 15-minute enrolment before the code is sent (finding 2).
import { type FormEvent, useRef, useState } from 'react';
import { FormMessage } from '../../../features/auth/form-message.tsx';
import {
  type FormError,
  genericFailure,
  throttleSeconds,
  useCountdown,
  type Wait,
  withSilentRetry,
} from '../../../features/auth/request-flow.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { TriangleAlert } from '../../../ui/icons.ts';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { normaliseRecoveryCode, RECOVERY_CODE_LENGTH } from './codes.ts';
import type { EnrolFactor, StepApi } from './step-flow.ts';
import { isDeadStep } from './step-flow.ts';
import { StepFooter, StepFrame } from './step-frame.tsx';

export interface CodeStepProps {
  readonly api: Pick<StepApi, 'mfaCode'>;
  /** `recovering`: the verify step offered only a code (an enrolment code may be used). */
  readonly phase: 'active' | 'recovering';
  readonly wait: Wait;
  /** The code opened an enrolment step with these factors to set up. */
  readonly onEnrol: (factors: readonly EnrolFactor[]) => void;
  readonly onDead: () => void;
  readonly onCancel: () => void;
  /** Back to the verify screen; absent when the code is the only factor. */
  readonly onBack?: (() => void) | undefined;
  /** The codes' throttle, shared by the app code and the recovery code (design 4.1 B4). */
  readonly codesUntil: number | null;
  readonly onCodesThrottled: (until: number) => void;
  /**
   * False where the browser has no passkeys. A code is spent on use and opens an enrolment that
   * needs a passkey, so the form is not offered at all (whole-PR review).
   */
  readonly passkeys: boolean;
}

export function CodeStep({
  api,
  phase,
  wait,
  codesUntil,
  onCodesThrottled,
  onEnrol,
  onDead,
  onCancel,
  onBack,
  passkeys,
}: CodeStepProps) {
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<FormError>(() =>
    codesUntil !== null && codesUntil > Date.now() ? { kind: 'throttled' } : null,
  );
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(Date.now, codesUntil);
  const fieldRef = useRef<HTMLInputElement>(null);
  const recovering = phase === 'recovering';

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || countdown.remaining > 0) return;
    const normalised = normaliseRecoveryCode(code);
    countdown.reset();
    if (normalised.length !== RECOVERY_CODE_LENGTH) {
      setFieldError(strings.mfa.codeLength);
      setFormError(null);
      fieldRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    setFormError(null);
    setBusy(true);
    const result = await withSilentRetry(() => api.mfaCode(normalised), wait);
    setBusy(false);
    if (result.ok) {
      onEnrol(result.data.factors);
      return;
    }
    const { failure } = result;
    if (isDeadStep(failure)) {
      onDead();
      return;
    }
    if (failure.kind === 'problem' && failure.code === 'invalid_credentials') {
      // The value stays, so a typo can be fixed.
      setFormError({ kind: 'message', text: strings.mfa.codeWrong });
      fieldRef.current?.focus();
      return;
    }
    const error = genericFailure(failure);
    if (error?.kind === 'throttled') onCodesThrottled(countdown.start(throttleSeconds(failure)));
    setFormError(error);
  };

  const waiting = countdown.remaining > 0;

  const footer = (
    <StepFooter>
      {onBack === undefined ? (
        <span />
      ) : (
        <Button variant="quiet" onClick={onBack}>
          {strings.mfa.back}
        </Button>
      )}
      <Button variant="quiet" onClick={onCancel}>
        {strings.mfa.cancel}
      </Button>
    </StepFooter>
  );
  const title = recovering ? strings.mfa.enrolmentTitle : strings.mfa.recoveryTitle;

  if (!passkeys) {
    return (
      <StepFrame title={title}>
        <InlineAlert tone="error">{strings.mfa.enrolNoPasskeys}</InlineAlert>
        {footer}
      </StepFrame>
    );
  }

  return (
    <StepFrame title={title} intro={recovering ? strings.mfa.recoveringIntro : undefined}>
      <div className="flex gap-2 rounded-card border-s-4 border-accent bg-surface-raised px-3 py-2 text-sm text-ink">
        <Icon icon={TriangleAlert} size={18} />
        <div className="flex flex-col gap-1">
          {recovering ? (
            <p>{strings.mfa.enrolmentWarning}</p>
          ) : (
            <>
              <p>{strings.mfa.recoveryWarning}</p>
              <p>{strings.mfa.recoveryTimeLimit}</p>
            </>
          )}
        </div>
      </div>
      <form method="post" noValidate onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={recovering ? strings.mfa.enrolmentField : strings.mfa.recoveryField}
          name="recovery-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={64}
          dir="ltr"
          inputClassName="font-mono"
          readOnly={busy}
          error={fieldError}
          inputRef={fieldRef}
        />
        <FormMessage error={formError} remaining={countdown.remaining} over={countdown.over} />
        <Button
          type="submit"
          block
          busy={busy}
          busyLabel={strings.mfa.confirming}
          disabled={normaliseRecoveryCode(code).length !== RECOVERY_CODE_LENGTH || waiting}
        >
          {strings.mfa.continue}
        </Button>
      </form>
      {footer}
    </StepFrame>
  );
}
