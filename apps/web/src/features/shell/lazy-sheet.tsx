// A settings sheet that loads only when it opens, so the admin's first load stays small. A failed
// download gets one reload when that may help (S7), else the section shows a message.
import { Component, type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react';
import { ChunkLoadError } from '../../platform/pwa/chunk.ts';
import { sendErrorReport } from '../../platform/telemetry/report.ts';
import { Skeleton } from '../../ui/skeleton.tsx';

interface Failure {
  readonly onChunkFailure: () => boolean;
  readonly onFailed: () => void;
}

class SheetBoundary extends Component<
  Failure & { readonly children: ReactNode },
  { readonly caught: boolean }
> {
  override state = { caught: false };

  static getDerivedStateFromError() {
    return { caught: true };
  }

  override componentDidCatch(error: unknown): void {
    sendErrorReport(error instanceof ChunkLoadError ? 'chunk' : 'render', error);
    const reloading = error instanceof ChunkLoadError && this.props.onChunkFailure();
    if (!reloading) this.props.onFailed();
  }

  override render(): ReactNode {
    return this.state.caught ? null : this.props.children;
  }
}

/** Mounted while the sheet is open; each opening makes a fresh lazy, since a failed one keeps its error. */
export function LazySheet<P extends object>({
  load,
  sheetProps,
  onChunkFailure,
  onFailed,
}: Failure & {
  readonly load: () => Promise<{ default: ComponentType<P> }>;
  readonly sheetProps: P;
}) {
  const [Sheet] = useState(() => lazy(load) as ComponentType<P>);
  return (
    <SheetBoundary onChunkFailure={onChunkFailure} onFailed={onFailed}>
      <Suspense fallback={<Skeleton />}>
        <Sheet {...sheetProps} />
      </Suspense>
    </SheetBoundary>
  );
}
