// The login screen (T0.7 design §5.1, V2–V5). Every API answer has a designed state; the server's
// English text is never shown, and the message never says which field was wrong.
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Api, ApiFailure, CurrentUser } from '../../platform/api/client.ts';
import {
  formatCountdown,
  LOGIN_CODE_PATTERN,
  normaliseLoginCode,
} from '../../platform/i18n/format.ts';
import { problemMessage, strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { PasswordField } from '../../ui/password-field.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import { TextField } from '../../ui/text-field.tsx';

/** Used when a 429 or 503 arrives without a usable Retry-After. */
const DEFAULT_RETRY_SECONDS = 60;
/** The one silent retry after a 503 waits at most this long (design V2). */
const MAX_SILENT_WAIT_SECONDS = 10;

type FormError =
  | { readonly kind: 'message'; readonly text: string; readonly requestId?: string | undefined }
  | { readonly kind: 'throttled' }
  | null;

export interface LoginScreenProps {
  readonly api: Pick<Api, 'login'>;
  readonly onSignedIn: (user: CurrentUser) => void;
  /** Shown once when the app arrived here because a session ended (design V2). */
  readonly notice?: string | undefined;
  /** Waits between the 503 answer and the silent retry; replaced in tests. */
  readonly wait?: (seconds: number) => Promise<void>;
}

const sleep = (seconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, seconds * 1000);
  });

export function LoginScreen({ api, onSignedIn, notice, wait = sleep }: LoginScreenProps) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [formError, setFormError] = useState<FormError>(null);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [throttleOver, setThrottleOver] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // The interval runs while a countdown is shown; it restarts only when one starts or ends.
  const counting = remaining > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => {
      setRemaining((value) => {
        if (value <= 1) {
          setFormError(null);
          setThrottleOver(true);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [counting]);

  const showFailure = (failure: ApiFailure): void => {
    if (failure.kind === 'network') {
      setFormError({ kind: 'message', text: strings.errors.offline });
      return;
    }
    switch (failure.code) {
      case 'invalid_credentials':
        setPassword('');
        setFormError({ kind: 'message', text: strings.errors.invalidCredentials });
        return;
      case 'too_many_attempts':
        setRemaining(failure.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS);
        setThrottleOver(false);
        setFormError({ kind: 'throttled' });
        return;
      case 'validation_failed':
        setCodeError(strings.login.codeLength);
        setFormError(null);
        return;
      case 'service_busy':
        setFormError({ kind: 'message', text: strings.errors.busy });
        return;
      case 'admin_login_unavailable':
        setFormError({ kind: 'message', text: problemMessage(failure.code) });
        return;
      default:
        setFormError({
          kind: 'message',
          text: strings.errors.unexpected,
          requestId: failure.requestId,
        });
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || remaining > 0) return;
    const normalised = normaliseLoginCode(code);
    setCode(normalised);
    setThrottleOver(false);
    if (!LOGIN_CODE_PATTERN.test(normalised)) {
      setCodeError(strings.login.codeLength);
      setFormError(null);
      codeRef.current?.focus();
      return;
    }
    setCodeError(undefined);
    setFormError(null);
    setBusy(true);
    let result = await api.login(normalised, password);
    if (!result.ok && result.failure.kind === 'problem' && result.failure.code === 'service_busy') {
      // A 503 is retried once, silently, after Retry-After (design V2).
      await wait(Math.min(result.failure.retryAfterSeconds ?? 1, MAX_SILENT_WAIT_SECONDS));
      result = await api.login(normalised, password);
    }
    setBusy(false);
    if (result.ok) onSignedIn(result.data);
    else showFailure(result.failure);
  };

  const filled = code.trim() !== '' && password !== '';
  const waiting = remaining > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-160 flex-col justify-end px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] lg:justify-center">
      <div className="mb-8 lg:text-center">
        <p className="text-sm text-ink-muted">{strings.appName}</p>
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
          {strings.login.title}
        </h1>
      </div>
      <form
        method="post"
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4 lg:mx-auto lg:w-100 lg:rounded-card lg:border lg:border-line lg:bg-surface-raised lg:p-6 lg:shadow-card"
      >
        {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
        <TextField
          label={strings.login.code}
          name="code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode="numeric"
          autoComplete="username"
          dir="ltr"
          inputClassName="tracking-[0.3em]"
          readOnly={busy}
          error={codeError}
          inputRef={codeRef}
        />
        <PasswordField
          label={strings.login.password}
          name="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          readOnly={busy}
        />
        {formError?.kind === 'message' ? (
          <InlineAlert tone="error">
            {formError.text}
            {formError.requestId ? <RequestReference id={formError.requestId} /> : null}
          </InlineAlert>
        ) : null}
        {formError?.kind === 'throttled' ? (
          <div className="flex flex-col gap-1">
            <InlineAlert tone="error">{strings.login.throttled}</InlineAlert>
            <span dir="ltr" className="text-center text-lg font-semibold tabular-nums">
              {formatCountdown(remaining)}
            </span>
          </div>
        ) : null}
        {throttleOver ? <InlineAlert tone="info">{strings.login.throttleOver}</InlineAlert> : null}
        <Button
          type="submit"
          block
          busy={busy}
          busyLabel={strings.login.submitting}
          disabled={!filled || waiting}
        >
          {strings.login.submit}
        </Button>
        <p className="text-sm text-ink-muted">{strings.login.help}</p>
      </form>
    </main>
  );
}
