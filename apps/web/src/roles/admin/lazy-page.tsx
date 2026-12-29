// A page of the admin's that loads when it first opens (T1.3a), so the first load stays small. A failed
// download gets one reload when that may help (S7), else a retry in place.
import { type ComponentType, useState } from 'react';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { LazySheet } from './lazy-sheet.tsx';
import { PageTitle } from './page-title.tsx';

export function LazyPage<P extends object>({
  title,
  load,
  pageProps,
  onChunkFailure,
}: {
  /** The heading while the page itself cannot show one. */
  readonly title: string;
  readonly load: () => Promise<{ default: ComponentType<P> }>;
  readonly pageProps: P;
  readonly onChunkFailure: () => boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="flex flex-col gap-3">
        <PageTitle>{title}</PageTitle>
        <InlineAlert tone="error">{strings.errorScreen.title}</InlineAlert>
        <Button variant="secondary" onClick={() => setFailed(false)}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  return (
    <LazySheet
      load={load}
      sheetProps={pageProps}
      onChunkFailure={onChunkFailure}
      onFailed={() => setFailed(true)}
    />
  );
}
