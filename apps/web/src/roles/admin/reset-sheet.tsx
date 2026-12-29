// The peer reset (T0.7b design 4.7): confirm, re-authenticate in place when the server asks, then
// show the enrolment code once. Loaded only when an admin opens it, with the sheet behind it.
// The code lives in this component's state only: never stored, logged, copied or put in the
// address. The result sheet cannot be dismissed by Esc, the backdrop or back; «تم» forgets it.
import { useEffect, useRef, useState } from 'react';
import type { Wait } from '../../features/auth/request-flow.ts';
import type { Api, PeerReset } from '../../platform/api/client.ts';
import { formatDateTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { holdBack } from '../../platform/router/router.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { FlowMessage, PasswordStep, useReauthFlow } from './reauth-flow.tsx';
import { adminStrings } from './strings.ts';

/** How the sheet ended without a code shown, for the settings page to say and act on. */
export type ResetEnd = 'closed' | 'gone' | 'forbidden';

export interface ResetSheetProps {
  readonly api: Pick<Api, 'peerReset' | 'reauth'>;
  readonly personId: string;
  readonly name: string;
  readonly onEnd: (end: ResetEnd) => void;
  readonly wait?: Wait;
}

export default function ResetSheet({ api, personId, name, onEnd, wait }: ResetSheetProps) {
  const [result, setResult] = useState<PeerReset | null>(null);
  const flow = useReauthFlow({
    api,
    action: () => api.peerReset(personId),
    onDone: setResult,
    onEnd,
    wait,
  });

  if (result !== null) return <ResultSheet result={result} onDone={() => onEnd('closed')} />;

  return (
    <Sheet title={adminStrings.reset} onClose={() => onEnd('closed')} busy={flow.busy}>
      {flow.step === 'confirm' ? (
        <>
          <div className="flex flex-col gap-1">
            <p>{adminStrings.resetLead}</p>
            <ul className="list-disc ps-5">
              <li>{adminStrings.resetSessions(isolate(name))}</li>
              <li>{adminStrings.resetFactors}</li>
              <li>{adminStrings.resetCode}</li>
            </ul>
            <p className="font-semibold">{adminStrings.handover}</p>
          </div>
          <FlowMessage flow={flow} />
          <div className="flex flex-col gap-2">
            <Button
              block
              variant="danger"
              busy={flow.busy}
              busyLabel={adminStrings.resetConfirm}
              disabled={flow.waiting}
              onClick={() => void flow.confirm()}
            >
              {adminStrings.resetConfirm}
            </Button>
            <Button block variant="secondary" disabled={flow.busy} onClick={() => onEnd('closed')}>
              {strings.shell.cancel}
            </Button>
          </div>
        </>
      ) : (
        <PasswordStep flow={flow} />
      )}
    </Sheet>
  );
}

/** The code, once: no copy, download or print (design 4.7, finding 7); «تم» is the only way out. */
export function ResultSheet({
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
    <Sheet title={adminStrings.resultTitle} onClose={onDone} dismissible={false}>
      <p dir="ltr" className="text-center font-mono text-[0.9375rem] whitespace-nowrap">
        <span aria-hidden="true">{result.enrolmentCode}</span>
        <span className="sr-only">{[...result.enrolmentCode].join(' ')}</span>
      </p>
      <p>{adminStrings.validUntil(formatDateTime(new Date(result.expiresAt)))}</p>
      <p className="font-semibold">{adminStrings.handover}</p>
      <Button block onClick={onDone}>
        {adminStrings.done}
      </Button>
    </Sheet>
  );
}
