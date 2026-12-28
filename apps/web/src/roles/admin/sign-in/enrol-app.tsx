// Enrolment step 2, the authenticator app (T0.7b design 4.3). The secret is asked for once when the
// step shows: a new request replaces the staged secret on the server, so only «إعادة المحاولة»
// after a failure asks again. The secret and its URI live in this component's state only, never
// in storage, the address, a log or anywhere but the user's own app (design §7).
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { FormMessage } from '../../../features/auth/form-message.tsx';
import {
  type FormError,
  genericFailure,
  throttleSeconds,
  useCountdown,
  type Wait,
  withSilentRetry,
} from '../../../features/auth/request-flow.ts';
import type { EnrolProgress, TotpEnrolment } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { ChevronDown, Copy, Smartphone } from '../../../ui/icons.ts';
import { TextField } from '../../../ui/text-field.tsx';
import { APP_CODE_LENGTH, grouped, isAppCode, normaliseAppCode, spelled } from './codes.ts';
import { QrCode } from './qr.tsx';
import type { StepApi } from './step-flow.ts';
import { isDeadStep } from './step-flow.ts';
import { mfaStrings } from './strings.ts';

type Secret =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly enrolment: TotpEnrolment }
  | { readonly state: 'failed'; readonly error: FormError };

/** The app link opens only an authenticator URI (defence in depth: the server sends only these). */
const OTPAUTH_PREFIX = 'otpauth://totp/';

export function EnrolApp({
  api,
  touch,
  wait,
  onDone,
  onDead,
}: {
  readonly api: Pick<StepApi, 'enrolTotp' | 'enrolTotpConfirm'>;
  readonly touch: boolean;
  readonly wait: Wait;
  readonly onDone: (data: EnrolProgress) => void;
  readonly onDead: () => void;
}) {
  const [secret, setSecret] = useState<Secret>({ state: 'loading' });
  const requested = useRef(false);

  const request = async (): Promise<void> => {
    setSecret({ state: 'loading' });
    const result = await withSilentRetry(api.enrolTotp, wait);
    if (result.ok) {
      setSecret({ state: 'ready', enrolment: result.data });
    } else if (isDeadStep(result.failure)) {
      onDead();
    } else {
      setSecret({ state: 'failed', error: genericFailure(result.failure) });
    }
  };

  // Once per step, also under React's development double mount.
  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    void request();
  });

  if (secret.state === 'loading') {
    return <p className="text-ink-muted">{strings.shell.loading}</p>;
  }
  if (secret.state === 'failed') {
    return (
      <div className="flex flex-col gap-3">
        <FormMessage error={secret.error} remaining={0} over={false} />
        <Button variant="secondary" block onClick={() => void request()}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  return (
    <AppSetup
      api={api}
      enrolment={secret.enrolment}
      touch={touch}
      wait={wait}
      onDone={onDone}
      onDead={onDead}
    />
  );
}

function AppSetup({
  api,
  enrolment,
  touch,
  wait,
  onDone,
  onDead,
}: {
  readonly api: Pick<StepApi, 'enrolTotpConfirm'>;
  readonly enrolment: TotpEnrolment;
  readonly touch: boolean;
  readonly wait: Wait;
  readonly onDone: (data: EnrolProgress) => void;
  readonly onDead: () => void;
}) {
  const [manual, setManual] = useState(false);
  const [copyNote, setCopyNote] = useState<string | undefined>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<FormError>(null);
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown();
  const keyRef = useRef<HTMLSpanElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const copyKey = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(enrolment.secret);
      setCopyNote(mfaStrings.keyCopied);
    } catch {
      // Clipboard refused: select the key so it can be copied by hand.
      const key = keyRef.current;
      if (key !== null) window.getSelection()?.selectAllChildren(key);
      setCopyNote(mfaStrings.copyKeyFailed);
    }
  };

  const confirm = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || countdown.remaining > 0) return;
    const normalised = normaliseAppCode(code);
    setCode(normalised);
    countdown.reset();
    if (!isAppCode(normalised)) {
      setError({ kind: 'message', text: mfaStrings.appConfirmWrong });
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const result = await withSilentRetry(() => api.enrolTotpConfirm(normalised), wait);
    setBusy(false);
    if (result.ok) {
      onDone(result.data);
      return;
    }
    const { failure } = result;
    if (isDeadStep(failure)) {
      onDead();
      return;
    }
    if (failure.kind === 'problem' && failure.code === 'invalid_credentials') {
      setCode('');
      setError({ kind: 'message', text: mfaStrings.appConfirmWrong });
      codeRef.current?.focus();
      return;
    }
    const generic = genericFailure(failure);
    if (generic?.kind === 'throttled') countdown.start(throttleSeconds(failure));
    setError(generic);
  };

  return (
    <div className="flex flex-col gap-4">
      <p>{mfaStrings.scan}</p>
      <div className="flex justify-center rounded-card border border-line bg-surface-raised p-2">
        <QrCode value={enrolment.uri} label={mfaStrings.qrLabel} />
      </div>
      {touch && enrolment.uri.startsWith(OTPAUTH_PREFIX) ? (
        <a
          href={enrolment.uri}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-card border border-line-strong bg-surface-raised px-5 font-semibold text-ink"
        >
          <Icon icon={Smartphone} />
          {mfaStrings.openInApp}
        </a>
      ) : null}
      <div className="rounded-card border border-line bg-surface-raised">
        <button
          type="button"
          aria-expanded={manual}
          onClick={() => setManual(!manual)}
          className="flex min-h-12 w-full items-center justify-between gap-2 px-3 text-start font-semibold text-primary"
        >
          {mfaStrings.manualToggle}
          <span className={manual ? 'rotate-180' : undefined}>
            <Icon icon={ChevronDown} size={18} />
          </span>
        </button>
        {manual ? (
          <div className="flex flex-col gap-2 px-3 pb-3 text-sm">
            <p
              dir="ltr"
              className="rounded-card bg-surface px-3 py-2 text-center font-mono text-base"
            >
              <span ref={keyRef} aria-hidden="true">
                {grouped(enrolment.secret)}
              </span>
              <span className="sr-only">{spelled(enrolment.secret)}</span>
            </p>
            <p className="text-ink-muted">{mfaStrings.manualSettings}</p>
            <Button variant="quiet" className="self-start px-0" onClick={() => void copyKey()}>
              <span className="inline-flex items-center gap-2">
                <Icon icon={Copy} size={18} />
                {mfaStrings.copyKey}
              </span>
            </Button>
            <p role="status" className="empty:hidden">
              {copyNote}
            </p>
          </div>
        ) : null}
      </div>
      <form method="post" noValidate onSubmit={confirm} className="flex flex-col gap-4">
        <TextField
          label={mfaStrings.appConfirmField}
          name="one-time-code"
          value={code}
          onChange={(event) => setCode(normaliseAppCode(event.target.value))}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={APP_CODE_LENGTH + 4}
          dir="ltr"
          inputClassName="tracking-[0.3em]"
          readOnly={busy}
          inputRef={codeRef}
        />
        <FormMessage error={error} remaining={countdown.remaining} over={countdown.over} />
        <Button
          type="submit"
          block
          busy={busy}
          busyLabel={mfaStrings.confirming}
          disabled={!isAppCode(code) || countdown.remaining > 0}
        >
          {mfaStrings.confirm}
        </Button>
      </form>
    </div>
  );
}
