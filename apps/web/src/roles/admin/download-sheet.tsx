// The backup download (T0.8c, D-108): confirm, re-authenticate when the server asks, fetch the
// encrypted file, then save it. The file lives in this component's state only, never in a cache.
import { useEffect, useRef, useState } from 'react';
import type { Wait } from '../../features/auth/request-flow.ts';
import type { Api, LatestBackup } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { FlowMessage, PasswordStep, useReauthFlow } from './reauth-flow.tsx';
import { adminStrings } from './strings.ts';

export type DownloadEnd = 'closed' | 'gone' | 'forbidden';

export interface DownloadSheetProps {
  readonly api: Pick<Api, 'downloadBackup' | 'reauth'>;
  readonly backup: Pick<NonNullable<LatestBackup['latest']>, 'key' | 'fileName'>;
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

export default function DownloadSheet({ api, backup, onEnd, wait }: DownloadSheetProps) {
  const [file, setFile] = useState<Blob | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const ready = useRef<HTMLDivElement>(null);
  const { key, fileName: name } = backup;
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
      return api.downloadBackup(key, transfer.current.signal);
    },
    onDone: (data) => {
      setFile(data);
      save(data, name);
    },
    onEnd,
    wait,
  });

  return (
    <Sheet title={adminStrings.backupDownload} onClose={() => onEnd('closed')} busy={flow.busy}>
      <div role="status">{file === null ? null : <p>{adminStrings.backupReady}</p>}</div>
      {file !== null ? (
        // A phone may refuse a save that no tap started, so the button stays.
        <div ref={ready} className="flex flex-col gap-2">
          <Button block onClick={() => save(file, name)}>
            {adminStrings.backupSave}
          </Button>
          <Button block variant="secondary" onClick={() => onEnd('closed')}>
            {adminStrings.done}
          </Button>
        </div>
      ) : flow.step === 'confirm' ? (
        <>
          <div className="flex flex-col gap-1">
            <p>{adminStrings.backupLead}</p>
            <p>{adminStrings.backupNotified}</p>
          </div>
          <FlowMessage flow={flow} />
          <div className="flex flex-col gap-2">
            <Button
              block
              busy={flow.busy}
              busyLabel={adminStrings.backupDownload}
              disabled={flow.waiting}
              onClick={() => void flow.confirm()}
            >
              {adminStrings.backupDownload}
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
