// Confirm, then re-authenticate in place when the server asks, then act: what the admin's sensitive
// sheets share (T0.7b design 4.7, T0.8c). The password lives in this state only.
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { FormMessage } from '../../features/auth/form-message.tsx';
import {
  type FormError,
  genericFailure,
  sleep,
  throttleSeconds,
  useCountdown,
  type Wait,
  withSilentRetry,
} from '../../features/auth/request-flow.ts';
import type { Api, ApiFailure, ApiResult } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { PasswordField } from '../../ui/password-field.tsx';

const isProblem = (failure: ApiFailure, code: string): boolean =>
  failure.kind === 'problem' && failure.code === code;

export interface ReauthFlow {
  readonly step: 'confirm' | 'reauth';
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly error: FormError;
  readonly remaining: number;
  readonly over: boolean;
  readonly password: string;
  readonly setPassword: (value: string) => void;
  readonly passwordRef: RefObject<HTMLInputElement | null>;
  readonly confirm: () => Promise<void>;
  readonly reauth: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

export function useReauthFlow<T>({
  api,
  action,
  onDone,
  onEnd,
  wait = sleep,
}: {
  readonly api: Pick<Api, 'reauth'>;
  readonly action: () => Promise<ApiResult<T>>;
  readonly onDone: (data: T) => void;
  /** The target no longer exists, or the caller may not act on it: the section says so. */
  readonly onEnd: (end: 'gone' | 'forbidden') => void;
  readonly wait?: Wait | undefined;
}): ReauthFlow {
  const [step, setStep] = useState<'confirm' | 'reauth'>('confirm');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const [password, setPassword] = useState('');
  const countdown = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);
  // Arriving at the password step, focus goes to the field, so the change is announced (§6).
  useEffect(() => {
    if (step === 'reauth') passwordRef.current?.focus();
  }, [step]);

  const fail = (failure: ApiFailure): void => {
    if (failure.kind === 'problem' && failure.status === 401) return; // The session ended (app).
    const generic = genericFailure(failure);
    if (generic?.kind === 'throttled') countdown.start(throttleSeconds(failure));
    setError(generic);
  };

  /** The action; after a fresh re-authentication a second reauth_required is not asked again. */
  const act = async (afterReauth: boolean): Promise<void> => {
    const result = await withSilentRetry(action, wait);
    if (result.ok) {
      setPassword('');
      onDone(result.data);
      return;
    }
    const { failure } = result;
    if (isProblem(failure, 'reauth_required') && !afterReauth) setStep('reauth');
    else if (isProblem(failure, 'not_found')) onEnd('gone');
    else if (isProblem(failure, 'forbidden')) onEnd('forbidden');
    else fail(failure);
  };

  const begin = (): void => {
    setBusy(true);
    setError(null);
    countdown.reset();
  };

  const confirm = async (): Promise<void> => {
    if (busy || countdown.remaining > 0) return;
    begin();
    await act(false);
    setBusy(false);
  };

  const reauth = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || countdown.remaining > 0 || password === '') return;
    begin();
    const result = await withSilentRetry(() => api.reauth(password), wait);
    if (result.ok) {
      // Back to the confirmation, so a failed action is retried from there, without the password.
      setPassword('');
      setStep('confirm');
      await act(true);
    } else if (isProblem(result.failure, 'invalid_credentials')) {
      setPassword('');
      setError({ kind: 'message', text: strings.admin.wrongPassword });
      passwordRef.current?.focus();
    } else {
      fail(result.failure);
    }
    setBusy(false);
  };

  return {
    step,
    busy,
    waiting: countdown.remaining > 0,
    error,
    remaining: countdown.remaining,
    over: countdown.over,
    password,
    setPassword,
    passwordRef,
    confirm,
    reauth,
  };
}

export function FlowMessage({ flow }: { readonly flow: ReauthFlow }) {
  return <FormMessage error={flow.error} remaining={flow.remaining} over={flow.over} />;
}

export function PasswordStep({ flow }: { readonly flow: ReauthFlow }) {
  return (
    <form method="post" noValidate onSubmit={flow.reauth} className="flex flex-col gap-4">
      <PasswordField
        label={strings.admin.currentPassword}
        name="current-password"
        autoComplete="current-password"
        value={flow.password}
        onChange={(event) => flow.setPassword(event.target.value)}
        readOnly={flow.busy}
        inputRef={flow.passwordRef}
      />
      <FlowMessage flow={flow} />
      <Button
        type="submit"
        block
        busy={flow.busy}
        busyLabel={strings.admin.continue}
        disabled={flow.password === '' || flow.waiting}
      >
        {strings.admin.continue}
      </Button>
    </form>
  );
}
