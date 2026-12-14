// The peer reset (T0.7b design 4.7): confirm, re-authenticate in place when the server asks, then
// show the enrolment code once. Loaded only when an admin opens it, with the sheet behind it.
// The code lives in this component's state only: never stored, logged, copied or put in the
// address. The result sheet cannot be dismissed by Esc, the backdrop or back; «تم» forgets it.
import { type FormEvent, useEffect, useRef, useState } from 'react';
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
import type { Api, ApiFailure, PeerReset } from '../../platform/api/client.ts';
import { formatDateTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { holdBack } from '../../platform/router/router.ts';
import { Button } from '../../ui/button.tsx';
import { PasswordField } from '../../ui/password-field.tsx';
import { Sheet } from '../../ui/sheet.tsx';

/** How the sheet ended without a code shown, for the settings page to say and act on. */
export type ResetEnd = 'closed' | 'gone' | 'forbidden';

export interface ResetSheetProps {
  readonly api: Pick<Api, 'peerReset' | 'reauth'>;
  readonly personId: string;
  readonly name: string;
  readonly onEnd: (end: ResetEnd) => void;
  readonly wait?: Wait;
}

type Phase =
  | { readonly kind: 'confirm' }
  | { readonly kind: 'reauth' }
  | { readonly kind: 'result'; readonly result: PeerReset };

const isProblem = (failure: ApiFailure, code: string): boolean =>
  failure.kind === 'problem' && failure.code === code;

export default function ResetSheet({ api, personId, name, onEnd, wait = sleep }: ResetSheetProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError>(null);
  const [password, setPassword] = useState('');
  const countdown = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);
  // Arriving at the password step, focus goes to the field, so the change is announced (§6).
  useEffect(() => {
    if (phase.kind === 'reauth') passwordRef.current?.focus();
  }, [phase.kind]);

  /** The reset; after a fresh re-authentication a second reauth_required is not asked again. */
  const reset = async (afterReauth: boolean): Promise<void> => {
    const result = await withSilentRetry(() => api.peerReset(personId), wait);
    if (result.ok) {
      setPassword('');
      setPhase({ kind: 'result', result: result.data });
      return;
    }
    const { failure } = result;
    if (isProblem(failure, 'reauth_required') && !afterReauth) {
      setPhase({ kind: 'reauth' });
      return;
    }
    if (isProblem(failure, 'not_found')) {
      onEnd('gone');
      return;
    }
    if (isProblem(failure, 'forbidden')) {
      onEnd('forbidden');
      return;
    }
    if (failure.kind === 'problem' && failure.status === 401) return; // The session ended (app).
    const generic = genericFailure(failure);
    if (generic?.kind === 'throttled') countdown.start(throttleSeconds(failure));
    setError(generic);
  };

  const confirm = async (): Promise<void> => {
    if (busy || countdown.remaining > 0) return;
    setBusy(true);
    setError(null);
    countdown.reset();
    await reset(false);
    setBusy(false);
  };

  const reauth = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || countdown.remaining > 0 || password === '') return;
    setBusy(true);
    setError(null);
    countdown.reset();
    const result = await withSilentRetry(() => api.reauth(password), wait);
    if (result.ok) {
      // Back to the confirmation, so a failed reset is retried from there, without the password.
      setPassword('');
      setPhase({ kind: 'confirm' });
      await reset(true);
      setBusy(false);
      return;
    }
    setBusy(false);
    const { failure } = result;
    if (isProblem(failure, 'invalid_credentials')) {
      setPassword('');
      setError({ kind: 'message', text: strings.admin.wrongPassword });
      passwordRef.current?.focus();
      return;
    }
    if (failure.kind === 'problem' && failure.status === 401) return;
    const generic = genericFailure(failure);
    if (generic?.kind === 'throttled') countdown.start(throttleSeconds(failure));
    setError(generic);
  };

  if (phase.kind === 'result') {
    return <ResultSheet result={phase.result} onDone={() => onEnd('closed')} />;
  }

  const waiting = countdown.remaining > 0;
  return (
    <Sheet title={strings.admin.reset} onClose={() => onEnd('closed')} busy={busy}>
      {phase.kind === 'confirm' ? (
        <>
          <div className="flex flex-col gap-1">
            <p>{strings.admin.resetLead}</p>
            <ul className="list-disc ps-5">
              <li>{strings.admin.resetSessions(isolate(name))}</li>
              <li>{strings.admin.resetFactors}</li>
              <li>{strings.admin.resetCode}</li>
            </ul>
            <p className="font-semibold">{strings.admin.handover}</p>
          </div>
          <FormMessage error={error} remaining={countdown.remaining} over={countdown.over} />
          <div className="flex flex-col gap-2">
            <Button
              block
              variant="danger"
              busy={busy}
              busyLabel={strings.admin.resetConfirm}
              disabled={waiting}
              onClick={() => void confirm()}
            >
              {strings.admin.resetConfirm}
            </Button>
            <Button block variant="secondary" disabled={busy} onClick={() => onEnd('closed')}>
              {strings.shell.cancel}
            </Button>
          </div>
        </>
      ) : (
        <form method="post" noValidate onSubmit={reauth} className="flex flex-col gap-4">
          <PasswordField
            label={strings.admin.currentPassword}
            name="current-password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            readOnly={busy}
            inputRef={passwordRef}
          />
          <FormMessage error={error} remaining={countdown.remaining} over={countdown.over} />
          <Button
            type="submit"
            block
            busy={busy}
            busyLabel={strings.admin.continue}
            disabled={password === '' || waiting}
          >
            {strings.admin.continue}
          </Button>
        </form>
      )}
    </Sheet>
  );
}

/** The code, once: no copy, download or print (design 4.7, finding 7); «تم» is the only way out. */
function ResultSheet({
  result,
  onDone,
}: {
  readonly result: PeerReset;
  readonly onDone: () => void;
}) {
  const release = useRef<(() => void) | null>(null);

  useEffect(() => {
    release.current = holdBack(window);
    const guard = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // Older engines ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => {
      window.removeEventListener('beforeunload', guard);
      release.current?.();
      release.current = null;
    };
  }, []);

  return (
    <Sheet title={strings.admin.resultTitle} onClose={onDone} dismissible={false}>
      <p dir="ltr" className="text-center font-mono text-[0.9375rem] whitespace-nowrap">
        <span aria-hidden="true">{result.enrolmentCode}</span>
        <span className="sr-only">{[...result.enrolmentCode].join(' ')}</span>
      </p>
      <p>{strings.admin.validUntil(formatDateTime(new Date(result.expiresAt)))}</p>
      <p className="font-semibold">{strings.admin.handover}</p>
      <Button block onClick={onDone}>
        {strings.admin.done}
      </Button>
    </Sheet>
  );
}
