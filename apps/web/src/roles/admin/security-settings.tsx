// «أمان حسابات الإدارة» on the settings page (T0.7b design 4.7): the active admins, each other one
// with a reset. The reset sheet loads only when it opens, so the admin's first load stays small.
import { Component, lazy, type ReactNode, Suspense, useEffect, useMemo, useState } from 'react';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { AdminList, Api } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { ChunkLoadError, loadChunk } from '../../platform/pwa/chunk.ts';
import { Button } from '../../ui/button.tsx';
import { Icon } from '../../ui/icon.tsx';
import { RotateCcw } from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { Loaded } from './admin-data.ts';
import { MessageAlert } from './notices.tsx';
import type { ResetEnd } from './reset-sheet.tsx';

const loadResetSheet = () => loadChunk(() => import('./reset-sheet.tsx'));

/** A reset sheet that failed to download: one reload when that may help (S7), else a message. */
class ResetBoundary extends Component<
  {
    readonly onChunkFailure: () => boolean;
    readonly onFailed: () => void;
    readonly children: ReactNode;
  },
  { readonly caught: boolean }
> {
  override state = { caught: false };

  static getDerivedStateFromError() {
    return { caught: true };
  }

  override componentDidCatch(error: unknown): void {
    const reloading = error instanceof ChunkLoadError && this.props.onChunkFailure();
    if (!reloading) this.props.onFailed();
  }

  override render(): ReactNode {
    return this.state.caught ? null : this.props.children;
  }
}

export function SecuritySettings({
  api,
  admins,
  reloadAdmins,
  ensureAdmins,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'peerReset' | 'reauth'>;
  readonly admins: Loaded<AdminList>;
  readonly reloadAdmins: () => Promise<void>;
  /** Reads the admins if they were never read. */
  readonly ensureAdmins: () => void;
  readonly onChunkFailure: () => boolean;
}) {
  const [target, setTarget] = useState<{ personId: string; name: string } | null>(null);
  const [notice, setNotice] = useState<ShellMessage | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => ensureAdmins(), [ensureAdmins]);
  // A failed lazy keeps its error, so each attempt gets a fresh component.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt makes a new component.
  const Reset = useMemo(() => lazy(loadResetSheet), [attempt]);

  const ended = (end: ResetEnd): void => {
    setTarget(null);
    if (end === 'gone') {
      setNotice({ text: strings.admin.resetGone });
      void reloadAdmins();
    } else if (end === 'forbidden') {
      setNotice({ text: strings.errors.forbidden });
    }
  };

  return (
    <section aria-labelledby="admin-security" className="mt-4 flex flex-col gap-3">
      <h2 id="admin-security" className="text-lg font-semibold">
        {strings.admin.securityTitle}
      </h2>
      {notice === null ? null : <MessageAlert message={notice} />}
      <AdminRows
        admins={admins}
        onRetry={() => void reloadAdmins()}
        onReset={(personId, name) => {
          setNotice(null);
          setTarget({ personId, name });
        }}
      />
      {target === null ? null : (
        <ResetBoundary
          key={attempt}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setTarget(null);
            setAttempt((value) => value + 1);
            setNotice({ text: strings.errorScreen.title });
          }}
        >
          <Suspense fallback={<Skeleton />}>
            <Reset api={api} personId={target.personId} name={target.name} onEnd={ended} />
          </Suspense>
        </ResetBoundary>
      )}
    </section>
  );
}

function AdminRows({
  admins,
  onRetry,
  onReset,
}: {
  readonly admins: Loaded<AdminList>;
  readonly onRetry: () => void;
  readonly onReset: (personId: string, name: string) => void;
}) {
  if (admins.status === 'loading') return <Skeleton />;
  if (admins.status === 'failed') {
    return (
      <div className="flex flex-col gap-3">
        <MessageAlert message={admins.message} />
        <Button variant="secondary" onClick={onRetry}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  const list = admins.data.admins;
  const others = list.filter((admin) => !admin.self);
  return (
    <>
      <ul className="flex flex-col gap-2">
        {list.map((admin) => (
          <li
            key={admin.personId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface-raised p-3"
          >
            <bdi className="font-semibold">{admin.self ? strings.admin.you : admin.fullName}</bdi>
            {admin.self ? null : (
              <Button variant="secondary" onClick={() => onReset(admin.personId, admin.fullName)}>
                <span className="inline-flex items-center gap-2">
                  <Icon icon={RotateCcw} size={18} />
                  {strings.admin.reset}
                </span>
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length === 0 ? (
        <InlineAlert tone="info">{strings.admin.noOtherAdmins}</InlineAlert>
      ) : null}
    </>
  );
}
