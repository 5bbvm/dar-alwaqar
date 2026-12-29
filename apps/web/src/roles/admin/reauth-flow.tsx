// Confirm, then re-authenticate in place when the server asks, then act: what the admin's sensitive
// sheets share (T0.7b design 4.7, T0.8c). The password lives in this state only.
import type { ProblemCode } from '@dar-alwaqar/shared';
import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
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
import { Button, type ButtonVariant } from '../../ui/button.tsx';
import { PasswordField } from '../../ui/password-field.tsx';
import { adminStrings } from './strings.ts';

const isProblem = (failure: ApiFailure, code: string): boolean =>
  failure.kind === 'problem' && failure.code === code;

/**
 * Called before a focused button gives way to the next control. A dialog that sees its focused element
 * removed takes the focus itself one frame later, away from the control that had just received it.
 */
export function releaseFocus(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

export interface ReauthFlow {
  readonly step: 'confirm' | 'reauth';
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly error: FormError;
  readonly remaining: number;
  readonly over: boolean;
  readonly password: string;
  readonly setPassword: (value: string) => void;
  /** Whether a try failed that may have been carried out all the same, or that shows the page is out of date. */
  readonly failed: () => boolean;
  readonly passwordRef: RefObject<HTMLInputElement | null>;
  readonly confirm: () => Promise<void>;
  readonly reauth: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

export function useReauthFlow<T>({
  api,
  action,
  onDone,
  onEnd,
  refused,
  hold = (work) => work(),
  wait = sleep,
}: {
  readonly api: Pick<Api, 'reauth'>;
  readonly action: () => Promise<ApiResult<T>>;
  readonly onDone: (data: T) => void;
  /** The target no longer exists, or the caller may not act on it: the section says so. */
  readonly onEnd: (end: 'gone' | 'forbidden') => void;
  /** The action's own message for a refusal it knows; undefined leaves it to the general ones. */
  readonly refused?: ((code: ProblemCode) => string | undefined) | undefined;
  /** Surrounds the action, its second try included, for one whose answer must not be missed. */
  readonly hold?: ((work: () => Promise<ApiResult<T>>) => Promise<ApiResult<T>>) | undefined;
  readonly wait?: Wait | undefined;
}): ReauthFlow {
  const [step, setStep] = useState<'confirm' | 'reauth'>('confirm');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const [password, setPassword] = useState('');
  const countdown = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);
  const failed = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
    let first: ApiResult<T> | null = null;
    const send = async (): Promise<ApiResult<T>> => {
      // The second try after a busy answer is not for someone who left meanwhile.
      if (first !== null && !mounted.current) return first;
      first = await action();
      return first;
    };
    const result = await hold(() => withSilentRetry(send, wait));
    if (result.ok) {
      setPassword('');
      onDone(result.data);
      return;
    }
    const { failure } = result;
    if (!isProblem(failure, 'reauth_required')) failed.current = true;
    // Nobody is here to read it, and the focus belongs to another page now.
    if (!mounted.current) return;
    if (isProblem(failure, 'reauth_required') && !afterReauth) {
      releaseFocus();
      setStep('reauth');
    } else if (isProblem(failure, 'not_found')) onEnd('gone');
    else if (isProblem(failure, 'forbidden')) onEnd('forbidden');
    else {
      const code = failure.kind === 'problem' ? failure.code : undefined;
      const text = code === undefined ? undefined : refused?.(code);
      if (text === undefined) fail(failure);
      else setError({ kind: 'message', text });
    }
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
      // Whoever went back while the password was checked no longer wants the action.
      if (!mounted.current) return;
      await act(true);
    } else if (isProblem(result.failure, 'invalid_credentials')) {
      setPassword('');
      setError({ kind: 'message', text: adminStrings.wrongPassword });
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
    failed: () => failed.current,
    passwordRef,
    confirm,
    reauth,
  };
}

export function FlowMessage({ flow }: { readonly flow: ReauthFlow }) {
  return <FormMessage error={flow.error} remaining={flow.remaining} over={flow.over} />;
}

export function PasswordStep({
  flow,
  help,
  submit = adminStrings.continue,
  variant = 'primary',
}: {
  readonly flow: ReauthFlow;
  readonly help?: ReactNode;
  /** What the button does, when the step replaces the action's own confirmation. */
  readonly submit?: string;
  readonly variant?: ButtonVariant;
}) {
  return (
    <form method="post" noValidate onSubmit={flow.reauth} className="flex flex-col gap-4">
      <PasswordField
        label={adminStrings.currentPassword}
        help={help}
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
        variant={variant}
        busy={flow.busy}
        busyLabel={submit}
        disabled={flow.password === '' || flow.waiting}
      >
        {submit}
      </Button>
    </form>
  );
}
