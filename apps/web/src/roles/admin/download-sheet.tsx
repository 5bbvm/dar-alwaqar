// The backup download (T0.8c, D-108): confirm, re-authenticate when the server asks, fetch the
// encrypted file, then save it. The file lives in this component's state only, never in a cache.
import { useEffect, useRef, useState } from 'react';
import type { Wait } from '../../features/auth/request-flow.ts';
import type { Api } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { FlowMessage, PasswordStep, useReauthFlow } from './reauth-flow.tsx';

export type DownloadEnd = 'closed' | 'gone' | 'forbidden';

export interface DownloadSheetProps {
  readonly api: Pick<Api, 'downloadBackup' | 'reauth'>;
  readonly backupKey: string;
  readonly onEnd: (end: DownloadEnd) => void;
  readonly wait?: Wait;
}

/** How long a save keeps its address: a browser may ask where to put the file before reading it. */
const SAVE_WINDOW_MS = 60_000;

function save(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), SAVE_WINDOW_MS);
}

export default function DownloadSheet({ api, backupKey, onEnd, wait }: DownloadSheetProps) {
  const [file, setFile] = useState<Blob | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const ready = useRef<HTMLDivElement>(null);
  const name = backupKey.slice(backupKey.lastIndexOf('/') + 1);
  // Leaving the sheet stops a transfer still running.
  useEffect(() => () => transfer.current?.abort(), []);
  // The confirm button is gone once the file is here: focus moves to saving it.
  useEffect(() => {
    if (file !== null) ready.current?.querySelector('button')?.focus();
  }, [file]);
  const cancel = () => {
    transfer.current?.abort();
    onEnd('closed');
  };
  const flow = useReauthFlow({
    api,
    action: () => {
      transfer.current = new AbortController();
      return api.downloadBackup(backupKey, transfer.current.signal);
    },
    onDone: (data) => {
      setFile(data);
      save(data, name);
    },
    onEnd,
    wait,
  });

  return (
    <Sheet title={strings.admin.backupDownload} onClose={() => onEnd('closed')} busy={flow.busy}>
      <div role="status">{file === null ? null : <p>{strings.admin.backupReady}</p>}</div>
      {file !== null ? (
        // A phone may refuse a save that no tap started, so the button stays.
        <div ref={ready} className="flex flex-col gap-2">
          <Button block onClick={() => save(file, name)}>
            {strings.admin.backupSave}
          </Button>
          <Button block variant="secondary" onClick={() => onEnd('closed')}>
            {strings.admin.done}
          </Button>
        </div>
      ) : flow.step === 'confirm' ? (
        <>
          <div className="flex flex-col gap-1">
            <p>{strings.admin.backupLead}</p>
            <p>{strings.admin.backupNotified}</p>
          </div>
          <FlowMessage flow={flow} />
          <div className="flex flex-col gap-2">
            <Button
              block
              busy={flow.busy}
              busyLabel={strings.admin.backupDownload}
              disabled={flow.waiting}
              onClick={() => void flow.confirm()}
            >
              {strings.admin.backupDownload}
            </Button>
            {/* Stays usable during the transfer, which can take minutes on mobile data. */}
            <Button block variant="secondary" onClick={cancel}>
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
