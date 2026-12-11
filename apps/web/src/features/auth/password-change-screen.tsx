// The forced password change (T0.7 design §5.2, V2, V3). There is no skip: the app shows this
// screen until the change succeeds. The length rule is live, as the server counts it; the
// commonness and personal-context rules are the server's, so they are marked only after it answers.
// When the proof of the password has gone stale (403 reauth_required), one inline step asks for
// the temporary password again, then repeats the change by itself.
import type { PasswordIssueCode } from '@dar-alwaqar/shared';
import { PASSWORD_LIMITS } from '@dar-alwaqar/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Api, ApiFailure, CurrentUser } from '../../platform/api/client.ts';
import { passwordLength } from '../../platform/i18n/format.ts';
import { passwordIssueMessage, strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Check, Circle, X } from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { PasswordField } from '../../ui/password-field.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import type { SessionAction, ShellMessage } from '../shell/types.ts';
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

export interface PasswordChangeScreenProps {
  readonly api: Pick<Api, 'changePassword' | 'reauth'>;
  readonly onChanged: (user: CurrentUser) => void;
  /** The quiet way out: sign out instead of choosing a password now (D-101 item 7). */
  readonly onSignOut: SessionAction;
  readonly wait?: Wait;
}

type RuleState = 'met' | 'failed' | 'pending';

function Rule({ state, children }: { readonly state: RuleState; readonly children: string }) {
  const icon = state === 'met' ? Check : state === 'failed' ? X : Circle;
  const tone =
    state === 'met' ? 'text-primary' : state === 'failed' ? 'text-danger' : 'text-ink-muted';
  return (
    <li className={`flex items-start gap-2 text-sm ${tone}`}>
      <span className="mt-0.5 shrink-0">
        <Icon icon={icon} size={16} />
      </span>
      <span>
        {children}
        {state === 'pending' ? null : (
          <span className="sr-only">
            {' '}
            {state === 'met' ? strings.passwordChange.ruleMet : strings.passwordChange.ruleFailed}
          </span>
        )}
      </span>
    </li>
  );
}

export function PasswordChangeScreen({
  api,
  onChanged,
  onSignOut,
  wait = sleep,
}: PasswordChangeScreenProps) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [issues, setIssues] = useState<readonly PasswordIssueCode[]>([]);
  const [formError, setFormError] = useState<FormError>(null);
  const [busy, setBusy] = useState(false);
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [current, setCurrent] = useState('');
  const [currentError, setCurrentError] = useState<string | undefined>();
  const [leaving, setLeaving] = useState(false);
  const [signOutError, setSignOutError] = useState<ShellMessage | null>(null);
  const countdown = useCountdown();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const currentRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (reauthNeeded) currentRef.current?.focus();
  }, [reauthNeeded]);

  const length = passwordLength(password);
  const lengthState: RuleState =
    password === ''
      ? 'pending'
      : length >= PASSWORD_LIMITS.minCodePoints && length <= PASSWORD_LIMITS.maxCodePoints
        ? 'met'
        : 'failed';
  const serverState = (issue: PasswordIssueCode): RuleState =>
    issues.includes(issue) ? 'failed' : 'pending';

  const showFailure = (failure: ApiFailure): void => {
    const code = failure.kind === 'problem' ? failure.code : undefined;
    if (code === 'reauth_required') {
      setReauthNeeded(true);
      setFormError(null);
    } else if (code === 'password_rejected' && failure.kind === 'problem') {
      setIssues(failure.issues);
      setFormError(
        failure.issues.length === 0
          ? { kind: 'message', text: strings.passwordIssues.rejected }
          : null,
      );
      passwordRef.current?.focus();
    } else if (code === 'unauthenticated') {
      // The app's session signal takes the user to the login screen (design V2).
      setFormError(null);
    } else {
      const error = genericFailure(failure);
      if (error?.kind === 'throttled') countdown.start(throttleSeconds(failure));
      setFormError(error);
    }
  };

  const change = async (): Promise<void> => {
    const result = await withSilentRetry(() => api.changePassword(password), wait);
    if (result.ok) onChanged(result.data);
    else showFailure(result.failure);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || leaving || countdown.remaining > 0) return;
    countdown.reset();
    setIssues([]);
    setFormError(null);
    if (length < PASSWORD_LIMITS.minCodePoints || length > PASSWORD_LIMITS.maxCodePoints) {
      setPasswordError(
        passwordIssueMessage(length < PASSWORD_LIMITS.minCodePoints ? 'too_short' : 'too_long'),
      );
      setConfirmError(undefined);
      passwordRef.current?.focus();
      return;
    }
    setPasswordError(undefined);
    if (confirm !== password) {
      setConfirmError(strings.passwordChange.mismatch);
      confirmRef.current?.focus();
      return;
    }
    setConfirmError(undefined);
    setBusy(true);
    await change();
    setBusy(false);
  };

  const submitReauth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || leaving || countdown.remaining > 0 || current === '') return;
    countdown.reset();
    setFormError(null);
    setCurrentError(undefined);
    setBusy(true);
    const result = await withSilentRetry(() => api.reauth(current), wait);
    if (result.ok) {
      setReauthNeeded(false);
      setCurrent('');
      await change();
    } else if (result.failure.kind === 'problem' && result.failure.code === 'invalid_credentials') {
      setCurrent('');
      setCurrentError(strings.passwordChange.reauthWrong);
      currentRef.current?.focus();
    } else {
      showFailure(result.failure);
    }
    setBusy(false);
  };

  const waiting = countdown.remaining > 0;
  const message = (
    <FormMessage error={formError} remaining={countdown.remaining} over={countdown.over} />
  );

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-160 flex-col px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="mb-6">
        <p className="text-sm text-ink-muted">{strings.appName}</p>
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
          {strings.passwordChange.title}
        </h1>
        <p className="mt-2 text-base text-ink-muted">{strings.passwordChange.intro}</p>
      </div>
      {reauthNeeded ? (
        <form method="post" noValidate onSubmit={submitReauth} className="flex flex-col gap-4">
          <InlineAlert tone="info">{strings.passwordChange.reauthPrompt}</InlineAlert>
          <PasswordField
            label={strings.passwordChange.reauthField}
            name="current-password"
            value={current}
            onChange={(event) => {
              setCurrent(event.target.value);
              setCurrentError(undefined);
            }}
            autoComplete="current-password"
            readOnly={busy}
            error={currentError}
            inputRef={currentRef}
          />
          {message}
          <Button
            type="submit"
            block
            busy={busy}
            busyLabel={strings.passwordChange.submitting}
            disabled={current === '' || waiting || leaving}
          >
            {strings.passwordChange.reauthSubmit}
          </Button>
        </form>
      ) : (
        <form method="post" noValidate onSubmit={submit} className="flex flex-col gap-4">
          <PasswordField
            label={strings.passwordChange.newPassword}
            name="new-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setIssues([]);
              setPasswordError(undefined);
            }}
            autoComplete="new-password"
            readOnly={busy}
            error={passwordError}
            inputRef={passwordRef}
            help={
              <div>
                <p className="sr-only">{strings.passwordChange.rules}</p>
                <ul className="mt-1 flex flex-col gap-1">
                  <Rule state={lengthState}>{strings.passwordChange.ruleLength}</Rule>
                  <Rule state={serverState('common')}>{strings.passwordChange.ruleCommon}</Rule>
                  <Rule state={serverState('contains_context')}>
                    {strings.passwordChange.ruleContext}
                  </Rule>
                </ul>
              </div>
            }
          />
          <PasswordField
            label={strings.passwordChange.confirm}
            name="confirm-password"
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setConfirmError(undefined);
            }}
            autoComplete="new-password"
            readOnly={busy}
            error={confirmError}
            inputRef={confirmRef}
          />
          {issues.length > 0 ? (
            <InlineAlert tone="error">
              <ul className="flex flex-col gap-1">
                {issues.map((issue) => (
                  <li key={issue}>{passwordIssueMessage(issue)}</li>
                ))}
              </ul>
            </InlineAlert>
          ) : null}
          {message}
          <Button
            type="submit"
            block
            busy={busy}
            busyLabel={strings.passwordChange.submitting}
            disabled={password === '' || confirm === '' || waiting || leaving}
          >
            {strings.passwordChange.submit}
          </Button>
        </form>
      )}
      <div className="mt-6 flex flex-col items-center gap-2">
        {signOutError === null ? null : (
          <InlineAlert tone="error">
            {signOutError.text}
            {signOutError.requestId ? <RequestReference id={signOutError.requestId} /> : null}
          </InlineAlert>
        )}
        <Button
          variant="quiet"
          disabled={busy}
          busy={leaving}
          busyLabel={strings.passwordChange.signOut}
          onClick={async () => {
            setLeaving(true);
            setSignOutError(null);
            setSignOutError(await onSignOut());
            setLeaving(false);
          }}
        >
          {strings.passwordChange.signOut}
        </Button>
      </div>
    </main>
  );
}
