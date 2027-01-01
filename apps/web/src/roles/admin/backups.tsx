// «النسخ الاحتياطية» on the settings page (T0.8c, D-108): when the newest backup was made, a warning
// when the nightly run stopped, and the download. Read each time the page opens, kept nowhere.
import { useState } from 'react';
import { type Loaded, MessageAlert } from '../../features/shell/failure.tsx';
import { LazySheet } from '../../features/shell/lazy-sheet.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { Api, LatestBackup } from '../../platform/api/client.ts';
import { formatDateTime, formatNumber } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { loadChunk } from '../../platform/pwa/chunk.ts';
import { Button } from '../../ui/button.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Download } from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { DownloadEnd } from './download-sheet.tsx';
import { useRead } from './queries.tsx';
import { adminStrings } from './strings.ts';

const loadDownloadSheet = () => loadChunk(() => import('./download-sheet.tsx'));

/** One decimal, and never 0 for a file that exists. */
const megabytes = (bytes: number): string =>
  formatNumber(Math.max(0.1, Math.round(bytes / 100_000) / 10));

export function Backups({
  api,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'latestBackup' | 'downloadBackup' | 'reauth'>;
  readonly onChunkFailure: () => boolean;
}) {
  const { state, reload } = useRead<LatestBackup>('latest-backup', api.latestBackup);
  const [target, setTarget] = useState<NonNullable<LatestBackup['latest']> | null>(null);
  const [notice, setNotice] = useState<ShellMessage | null>(null);

  const ended = (end: DownloadEnd): void => {
    setTarget(null);
    if (end === 'gone') {
      setNotice({ text: adminStrings.backupGone });
      void reload();
    } else if (end === 'forbidden') {
      setNotice({ text: strings.errors.forbidden });
    }
  };

  return (
    <section aria-labelledby="admin-backups" className="mt-8 flex flex-col gap-3">
      <h2 id="admin-backups" className="text-lg font-semibold">
        {adminStrings.backupsTitle}
      </h2>
      {notice === null ? null : <MessageAlert message={notice} />}
      <Latest
        state={state}
        onRetry={() => void reload()}
        onDownload={(latest) => {
          setNotice(null);
          setTarget(latest);
        }}
      />
      {target === null ? null : (
        <LazySheet
          load={loadDownloadSheet}
          sheetProps={{ api, backup: target, onEnd: ended }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setTarget(null);
            setNotice({ text: strings.errorScreen.title });
          }}
        />
      )}
    </section>
  );
}

function Latest({
  state,
  onRetry,
  onDownload,
}: {
  readonly state: Loaded<LatestBackup>;
  readonly onRetry: () => void;
  readonly onDownload: (latest: NonNullable<LatestBackup['latest']>) => void;
}) {
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col gap-3">
        <MessageAlert message={state.message} />
        <Button variant="secondary" onClick={onRetry}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  const { latest, stale } = state.data;
  return (
    <>
      {stale ? <InlineAlert tone="error">{adminStrings.backupStale}</InlineAlert> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface-raised p-3">
        {latest === null ? (
          <p>{adminStrings.backupNone}</p>
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-sm text-ink-muted">{adminStrings.backupLatest}</p>
              <p className="font-semibold">{formatDateTime(new Date(latest.takenAt))}</p>
              <p className="text-sm text-ink-muted">
                {adminStrings.backupSize(megabytes(latest.sizeBytes))}
              </p>
            </div>
            <Button variant="secondary" onClick={() => onDownload(latest)}>
              <span className="inline-flex items-center gap-2">
                <Icon icon={Download} size={18} />
                {adminStrings.backupDownload}
              </span>
            </Button>
          </>
        )}
      </div>
    </>
  );
}
