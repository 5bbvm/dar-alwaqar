// The second step at sign-in (T0.7b design 4.1): a passkey first, then an app code, then a recovery
// code, each shown only when the server offers it. The app code's throttle never blocks the
// passkey, which the server does not throttle per account (Q1).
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
import { KeyRound, LifeBuoy } from '../../../ui/icons.ts';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { APP_CODE_LENGTH, isAppCode, normaliseAppCode } from './codes.ts';
import type { Factor, StepApi, StepEvents } from './step-flow.ts';
import { isDeadStep, useUnmountSignal } from './step-flow.ts';
import { StepFooter, StepFrame } from './step-frame.tsx';
import { type CredentialsApi, getPasskey } from './webauthn/ceremony.ts';

export interface SecondStepProps extends Pick<StepEvents, 'onSignedIn' | 'onCancel'> {
  readonly api: StepApi;
  readonly factors: readonly Factor[];
  /** The browser's credentials, or undefined where passkeys are not supported. */
  readonly credentials: CredentialsApi | undefined;
  readonly wait: Wait;
  readonly onDead: () => void;
  readonly onUseCode: () => void;
  /** The codes' throttle, shared by the app code and the recovery code (design 4.1 B4). */
  readonly codesUntil: number | null;
  readonly onCodesThrottled: (until: number) => void;
}

export function SecondStep({
  api,
  factors,
  credentials,
  wait,
  codesUntil,
  onCodesThrottled,
  onSignedIn,
  onCancel,
  onDead,
  onUseCode,
}: SecondStepProps) {
  const offersPasskey = factors.includes('passkey');
  const offersTotp = factors.includes('totp');
  // A recovery code ends both factors and opens an enrolment that needs a passkey, so it is not
  // offered where the browser has none (whole-PR review).
  const offersCode = factors.includes('code') && credentials !== undefined;

  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<FormError>(() =>
    codesUntil !== null && codesUntil > Date.now() ? { kind: 'throttled' } : null,
  );
  const [passkeyError, setPasskeyError] = useState<FormError>(null);
  const [busy, setBusy] = useState<'passkey' | 'totp' | null>(null);
  const codeWait = useCountdown(Date.now, codesUntil);
  const passkeyWait = useCountdown();
  const signal = useUnmountSignal();
  const codeRef = useRef<HTMLInputElement>(null);

  const signInWithPasskey = async (): Promise<void> => {
    if (busy !== null || passkeyWait.remaining > 0 || credentials === undefined) return;
    setBusy('passkey');
    setPasskeyError(null);
    passkeyWait.reset();
    // Fresh options every time: the server spends each challenge on use.
    const options = await withSilentRetry(api.mfaPasskeyOptions, wait);
    if (!options.ok) {
      setBusy(null);
      failPasskey(options.failure);
      return;
    }
    const ceremony = await getPasskey(credentials, options.data, signal());
    if (!ceremony.ok) {
      setBusy(null);
      setPasskeyError({
        kind: 'message',
        text:
          ceremony.reason === 'cancelled'
            ? strings.mfa.passkeyCancelled
            : strings.mfa.passkeyUnusable,
      });
      return;
    }
    const result = await withSilentRetry(() => api.mfaPasskey(ceremony.value), wait);
    setBusy(null);
    if (result.ok) onSignedIn(result.data);
    else failPasskey(result.failure);
  };

  const failPasskey = (failure: Parameters<typeof isDeadStep>[0]): void => {
    if (isDeadStep(failure)) {
      onDead();
      return;
    }
    if (failure.kind === 'problem' && failure.code === 'invalid_credentials') {
      setPasskeyError({ kind: 'message', text: strings.mfa.passkeyRejected });
      return;
    }
    const error = genericFailure(failure);
    if (error?.kind === 'throttled') passkeyWait.start(throttleSeconds(failure));
    setPasskeyError(error);
  };

  const submitCode = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy !== null || codeWait.remaining > 0) return;
    const normalised = normaliseAppCode(code);
    setCode(normalised);
    codeWait.reset();
    if (!isAppCode(normalised)) {
      setCodeError({ kind: 'message', text: strings.mfa.appCodeWrong });
      codeRef.current?.focus();
      return;
    }
    setBusy('totp');
    setCodeError(null);
    const result = await withSilentRetry(() => api.mfaTotp(normalised), wait);
    setBusy(null);
    if (result.ok) {
      onSignedIn(result.data);
      return;
    }
    const { failure } = result;
    if (isDeadStep(failure)) {
      onDead();
      return;
    }
    if (failure.kind === 'problem' && failure.code === 'invalid_credentials') {
      setCode('');
      setCodeError({ kind: 'message', text: strings.mfa.appCodeWrong });
      codeRef.current?.focus();
      return;
    }
    const error = genericFailure(failure);
    if (error?.kind === 'throttled') onCodesThrottled(codeWait.start(throttleSeconds(failure)));
    setCodeError(error);
  };

  const codesWaiting = codeWait.remaining > 0;
  const passkeyUsable = offersPasskey && credentials !== undefined;

  return (
    <StepFrame title={strings.mfa.verifyTitle} intro={strings.mfa.verifyIntro}>
      {offersPasskey ? (
        passkeyUsable ? (
          <div className="flex flex-col gap-2">
            <Button
              block
              busy={busy === 'passkey'}
              busyLabel={strings.mfa.confirming}
              disabled={passkeyWait.remaining > 0}
              onClick={() => void signInWithPasskey()}
            >
              <span className="inline-flex items-center gap-2">
                <Icon icon={KeyRound} />
                {strings.mfa.passkeySignIn}
              </span>
            </Button>
            <FormMessage
              error={passkeyError}
              remaining={passkeyWait.remaining}
              over={passkeyWait.over}
            />
          </div>
        ) : (
          <InlineAlert tone="info">{strings.mfa.passkeyUnsupported}</InlineAlert>
        )
      ) : null}

      {offersPasskey && offersTotp ? (
        <div
          aria-hidden="true"
          className="flex items-center gap-3 text-sm text-ink-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line"
        >
          {strings.mfa.or}
        </div>
      ) : null}

      {offersTotp ? (
        <form method="post" noValidate onSubmit={submitCode} className="flex flex-col gap-4">
          <TextField
            label={strings.mfa.appCode}
            name="one-time-code"
            value={code}
            onChange={(event) => setCode(normaliseAppCode(event.target.value))}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={APP_CODE_LENGTH + 4}
            dir="ltr"
            placeholder={strings.mfa.appCodePlaceholder}
            inputClassName="tracking-[0.3em]"
            readOnly={busy === 'totp' || codesWaiting}
            help={strings.mfa.appCodeHelp}
            inputRef={codeRef}
          />
          <FormMessage error={codeError} remaining={codeWait.remaining} over={codeWait.over} />
          {codesWaiting && passkeyUsable ? (
            <InlineAlert tone="info">{strings.mfa.passkeyNow}</InlineAlert>
          ) : null}
          <Button
            type="submit"
            block
            variant={passkeyUsable ? 'secondary' : 'primary'}
            busy={busy === 'totp'}
            busyLabel={strings.mfa.confirming}
            disabled={!isAppCode(code) || codesWaiting}
          >
            {strings.mfa.confirm}
          </Button>
        </form>
      ) : null}

      {offersCode ? (
        <Button variant="quiet" disabled={codesWaiting} onClick={onUseCode}>
          <span className="inline-flex items-center gap-2">
            <Icon icon={LifeBuoy} />
            {strings.mfa.useRecoveryCode}
          </span>
        </Button>
      ) : null}

      <StepFooter>
        <Button variant="quiet" onClick={onCancel}>
          {strings.mfa.cancel}
        </Button>
      </StepFooter>
      <p className="text-sm text-ink-muted">{strings.mfa.lostAccess}</p>
    </StepFrame>
  );
}
