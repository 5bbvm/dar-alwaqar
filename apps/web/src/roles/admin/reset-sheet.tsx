// The peer reset (T0.7b design 4.7): confirm, re-authenticate in place when the server asks, then
// the slip guard shows the enrolment code once (setup-code-sheet.tsx). Loaded only when an admin opens it.
import type { Wait } from '../../features/auth/request-flow.ts';
import type { Api } from '../../platform/api/client.ts';
import { isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { FlowMessage, PasswordStep, useReauthFlow } from './reauth-flow.tsx';
import type { SlipStore } from './slips.ts';
import { adminStrings } from './strings.ts';

/** How the sheet ended, for the settings page to say and act on. */
export type ResetEnd = 'closed' | 'code' | 'outdated' | 'gone' | 'forbidden';

export interface ResetSheetProps {
  readonly api: Pick<Api, 'peerReset' | 'reauth'>;
  readonly slips: SlipStore;
  readonly personId: string;
  readonly name: string;
  readonly onEnd: (end: ResetEnd) => void;
  readonly wait?: Wait;
}

export default function ResetSheet({ api, slips, personId, name, onEnd, wait }: ResetSheetProps) {
  const flow = useReauthFlow({
    api,
    action: () => slips.reveal({ personId, fullName: name }, () => api.peerReset(personId)),
    hold: slips.hold,
    onDone: () => onEnd('code'),
    onEnd,
    wait,
  });

  const close = (): void => onEnd(flow.failed() ? 'outdated' : 'closed');

  return (
    <Sheet title={adminStrings.reset} onClose={close} busy={flow.busy}>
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
            <Button block variant="secondary" disabled={flow.busy} onClick={close}>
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
