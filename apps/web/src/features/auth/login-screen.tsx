// The login screen (T0.7 design §5.1, V2–V5). Every API answer has a designed state; the server's
// English text is never shown, and the message never says which field was wrong.

import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Api, ApiFailure, CurrentUser, PendingStep } from '../../platform/api/client.ts';
import { LOGIN_CODE_PATTERN, normaliseLoginCode } from '../../platform/i18n/format.ts';
import { problemMessage, strings } from '../../platform/i18n/strings.ts';
import type { InstallStore } from '../../platform/pwa/install.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { PasswordField } from '../../ui/password-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { InstallCard } from '../shell/install-card.tsx';
import { FormMessage } from './form-message.tsx';
import {
  type FormError,
  genericFailure,
  sleep,
  throttleSeconds,
  useCountdown,
  type Wait,
  withSilentRetry,
} from './request-flow.ts';

export interface LoginScreenProps {
  readonly api: Pick<Api, 'login'>;
  readonly onSignedIn: (user: CurrentUser) => void;
  /** An admin account: the password was right and a second-factor step opened (T0.7b). */
  readonly onStep: (step: PendingStep) => void;
  /** Shown once when the app arrived here because a session ended (design V2). */
  readonly notice?: string | undefined;
  /** Waits between the 503 answer and the silent retry; replaced in tests. */
  readonly wait?: Wait;
  /** Install guidance, collapsed, for iOS and in-app browsers (design V7, D-101 item 8). */
  readonly install?: InstallStore | undefined;
}

export function LoginScreen({
  api,
  onSignedIn,
  onStep,
  notice,
  wait = sleep,
  install,
}: LoginScreenProps) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [formError, setFormError] = useState<FormError>(null);
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown();
  const codeRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const showFailure = (failure: ApiFailure): void => {
    const code = failure.kind === 'problem' ? failure.code : undefined;
    if (code === 'invalid_credentials') {
      setPassword('');
      setFormError({ kind: 'message', text: strings.errors.invalidCredentials });
    } else if (code === 'validation_failed') {
      setCodeError(strings.login.codeLength);
      setFormError(null);
      codeRef.current?.focus();
    } else if (
      code === 'admin_login_unavailable' ||
      code === 'mfa_grant_required' ||
      code === 'temporary_password_expired'
    ) {
      setFormError({ kind: 'message', text: problemMessage(code) });
    } else {
      const error = genericFailure(failure);
      if (error?.kind === 'throttled') countdown.start(throttleSeconds(failure));
      setFormError(error);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || countdown.remaining > 0) return;
    const normalised = normaliseLoginCode(code);
    setCode(normalised);
    countdown.reset();
    if (!LOGIN_CODE_PATTERN.test(normalised)) {
      setCodeError(strings.login.codeLength);
      setFormError(null);
      codeRef.current?.focus();
      return;
    }
    setCodeError(undefined);
    setFormError(null);
    setBusy(true);
    const result = await withSilentRetry(() => api.login(normalised, password), wait);
    setBusy(false);
    if (!result.ok) showFailure(result.failure);
    else if (result.data.kind === 'step') onStep(result.data.step);
    else onSignedIn(result.data.user);
  };

  const filled = code.trim() !== '' && password !== '';
  const waiting = countdown.remaining > 0;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-160 flex-col justify-end px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] lg:justify-center">
      {install === undefined ? null : <InstallCard install={install} collapsed />}
      <div className="mb-8 lg:text-center [@media(max-height:500px)]:mb-4">
        {/* With the keyboard open on a short screen, only the heading stays (design V5). */}
        <p className="text-sm text-ink-muted [@media(max-height:500px)]:hidden">
          {strings.appName}
        </p>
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
          onChange={(event) => setCode(normaliseLoginCode(event.target.value))}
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
        <FormMessage error={formError} remaining={countdown.remaining} over={countdown.over} />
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
