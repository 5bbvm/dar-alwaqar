// The record loads apart from the parent's first load (T3.3), and is asked for early, so that a connection lost later
// does not take it away. The shell shows the heading.
import { useEffect, useState } from 'react';
import { LoadFailure } from '../../features/shell/failure.tsx';
import { LazySheet } from '../../features/shell/lazy-sheet.tsx';
import { strings } from '../../platform/i18n/strings.ts';
import { loadChunk } from '../../platform/pwa/chunk.ts';
import type { RecordProps } from './record-page.tsx';

const load = () =>
  loadChunk(() => import('./record-page.tsx')).then(({ RecordPage }) => ({ default: RecordPage }));

/** A failure is not lost: it comes again, and shows, when the page is opened. */
export function usePreparedRecord(): void {
  useEffect(() => void load().catch(() => undefined), []);
}

export function LazyRecord({
  onChunkFailure,
  ...page
}: RecordProps & { readonly onChunkFailure: () => boolean }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <div className="mt-4">
      <LoadFailure message={{ text: strings.errorScreen.title }} onRetry={() => setFailed(false)} />
    </div>
  ) : (
    <LazySheet
      load={load}
      sheetProps={page}
      onChunkFailure={onChunkFailure}
      onFailed={() => setFailed(true)}
    />
  );
}
