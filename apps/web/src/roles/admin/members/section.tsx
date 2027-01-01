// «أعضاء الإدارة» on the settings page (T0.7b design 4.7, T1.3c, screen 32): every admin, and what another one
// may change about them. The sheets load when they open, so the admin's first load stays small.
import { useState } from 'react';
import { MessageAlert } from '../../../features/shell/failure.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import type { ShellMessage } from '../../../features/shell/types.ts';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { useRouter } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import type { MemberEnd } from './member-sheet.tsx';
import { type Member, useMembers } from './members-api.ts';

/**
 * A slip or a code is shown once, by the adding screens or the code's sheet: they are here before one is asked
 * for, so a failed download can never leave it without a page.
 */
const withSlips = async <T,>(load: () => Promise<T>): Promise<T> => {
  await Promise.all([
    loadChunk(() => import('../people/pages.tsx')),
    loadChunk(() => import('../people/add.tsx')),
    loadChunk(() => import('../setup-code-sheet.tsx')),
  ]);
  return loadChunk(load);
};
const loadMember = () => withSlips(() => import('./member-sheet.tsx'));
export const loadAddMember = () => withSlips(() => import('./add-sheet.tsx'));

export function MembersSection({
  api,
  slips,
  onChanged,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'peerReset' | 'reauth'>;
  readonly slips: SlipStore;
  /** The admins' names are shown elsewhere too. */
  readonly onChanged: () => void;
  readonly onChunkFailure: () => boolean;
}) {
  const history = useRouter();
  const toast = useToast();
  const { state, reload } = useMembers(api);
  const [open, setOpen] = useState<Member | 'add' | null>(null);
  const [notice, setNotice] = useState<ShellMessage | null>(null);

  const show = (next: Member | 'add') => (): void => {
    setNotice(null);
    setOpen(next);
  };
  const ended = (end: MemberEnd): void => {
    setOpen(null);
    if (end === 'closed') return;
    if (end === 'forbidden') {
      setNotice({ text: strings.errors.forbidden });
      return;
    }
    if (end === 'gone') setNotice({ text: adminStrings.resetGone });
    if (end === 'saved') toast(adminStrings.saved);
    onChanged();
    void reload();
    if (end === 'slip') history.push(ADD_PATH);
  };
  const failure = {
    onChunkFailure,
    onFailed: () => {
      setOpen(null);
      setNotice({ text: strings.errorScreen.title });
    },
  };

  return (
    <section aria-labelledby="admin-members" className="mt-4 flex flex-col gap-3">
      <h2 id="admin-members" className="text-lg font-semibold">
        {adminStrings.members}
      </h2>
      {notice === null ? null : <MessageAlert message={notice} />}
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <div className="flex flex-col items-start gap-3">
          <MessageAlert message={state.message} />
          <Button variant="secondary" onClick={() => void reload()}>
            {strings.errors.retry}
          </Button>
        </div>
      ) : null}
      {state.status === 'ready' ? (
        <>
          <ul className="flex flex-col gap-2">
            {state.data.admins.map((member) => (
              <Row key={member.personId} member={member} onManage={show(member)} />
            ))}
          </ul>
          {state.data.admins.some((one) => !one.self && one.status === 'active') ? null : (
            <InlineAlert tone="info">{adminStrings.noOtherAdmins}</InlineAlert>
          )}
          <Button block variant="secondary" onClick={show('add')}>
            {adminStrings.addMember}
          </Button>
        </>
      ) : null}
      {open === 'add' ? (
        <LazySheet
          load={loadAddMember}
          sheetProps={{
            api,
            slips,
            onEnd: ended,
            onOpenFile: (personId: string) => history.push(`/people/${personId}`),
          }}
          {...failure}
        />
      ) : null}
      {open === null || open === 'add' ? null : (
        <LazySheet
          load={loadMember}
          sheetProps={{ api, slips, member: open, onEnd: ended }}
          {...failure}
        />
      )}
    </section>
  );
}

function Row({ member, onManage }: { readonly member: Member; readonly onManage: () => void }) {
  const { fullName, self, status, secondFactor } = member;
  return (
    <li className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-raised p-3">
      <span className="min-w-0">
        <bdi className="block font-semibold wrap-anywhere">
          {self ? adminStrings.you : fullName}
        </bdi>
        {self ? null : (
          <span className="block text-sm text-ink-muted">
            {secondFactor ? adminStrings.secondFactorOn : adminStrings.secondFactorMissing}
          </span>
        )}
      </span>
      {self ? null : (
        <span className="flex shrink-0 items-center gap-2">
          {status === 'disabled' ? (
            <span className="rounded-full border border-danger px-3 py-0.5 text-sm text-danger">
              {adminStrings.memberDisabled}
            </span>
          ) : null}
          <Button
            variant="quiet"
            aria-label={adminStrings.manageNamed(isolate(fullName))}
            onClick={onManage}
          >
            {adminStrings.manage}
          </Button>
        </span>
      )}
    </li>
  );
}
