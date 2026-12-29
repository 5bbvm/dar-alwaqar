// One person's page (screens 24 and 27): who they are, their login code and roles, and what an admin may
// change. The children, the section and the notifications join it with their own tickets.
import { useEffect, useRef, useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { useRouter } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { LazySheet } from '../lazy-sheet.tsx';
import { PageTitle } from '../page-title.tsx';
import { useRead } from '../queries.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import type { AccountAction, AccountEnd } from './account-sheets.tsx';
import { AccountPill, Chip, CodeDigits, LoadFailure } from './parts.tsx';
import {
  MANAGED_ROLES,
  type ManagedRole,
  type PersonPage as Person,
  readPerson,
} from './people-api.ts';
import { peopleStrings } from './strings.ts';

const loadSheets = () => loadChunk(() => import('./account-sheets.tsx'));
/**
 * A new password is shown once, by the adding screens: they are here before it is asked for, so a failed
 * download can never leave it without a page.
 */
const loadWithSlips = async () => {
  await loadChunk(() => import('./add.tsx'));
  return loadSheets();
};

export function PersonPage({
  api,
  slips,
  personId,
  onAdminRenamed,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly slips: SlipStore;
  readonly personId: string;
  /** The admins' names are shown elsewhere too. */
  readonly onAdminRenamed: () => void;
  readonly onChunkFailure: () => boolean;
}) {
  const history = useRouter();
  const toast = useToast();
  const { state, reload } = useRead<Person>(`person:${personId}`, () => readPerson(api, personId));
  const [action, setAction] = useState<AccountAction | null>(null);
  const [onlyRole, setOnlyRole] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const data = state.status === 'ready' ? state.data : null;
  // A change can take away the button that asked for it: the focus goes to the name then, not nowhere.
  useEffect(() => {
    const { activeElement, body } = document;
    if (data !== null && (activeElement === null || activeElement === body)) {
      pageRef.current?.querySelector('h1')?.focus();
    }
  }, [data]);

  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return (
      <>
        <PageTitle>{strings.tabs.people}</PageTitle>
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      </>
    );
  }
  const person = state.data;
  const { fullName, student, account } = person;
  const held = account?.roles ?? [];
  const admin = held.includes('admin');
  const disabled = account?.status === 'disabled';
  // Not changed here: a student's file, and the admin role.
  const fixed = [
    ...(student && !held.includes('student') ? (['student'] as const) : []),
    ...held.filter((role) => role === 'admin' || role === 'student'),
  ];

  const open = (next: AccountAction) => (): void => {
    setOnlyRole(false);
    setAction(next);
  };
  const changeRole = (role: ManagedRole) => (): void => {
    if (!held.includes(role)) open({ kind: 'grant', role })();
    else if (held.length > 1) open({ kind: 'revoke', role })();
    else setOnlyRole(true);
  };
  const end = (how: AccountEnd): void => {
    setAction(null);
    // Also when the admin went back meanwhile: the slip is shown wherever they are.
    if (how === 'slip') history.push(ADD_PATH);
    if (how === 'slip' || how === 'closed') return;
    if (how === 'saved') {
      toast(adminStrings.saved);
      if (admin && action?.kind === 'rename') onAdminRenamed();
    }
    void reload();
  };

  return (
    <div ref={pageRef} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <PageTitle>
          <bdi>{fullName}</bdi>
        </PageTitle>
        {disabled ? null : (
          <Button variant="quiet" className="shrink-0" onClick={open({ kind: 'rename' })}>
            {peopleStrings.rename}
          </Button>
        )}
      </div>
      {account === null ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3 empty:hidden">
          {account.loginCode === null ? null : (
            <div className="flex-1 rounded-card border border-line bg-surface-raised p-3">
              <p className="text-sm text-ink-muted">{strings.login.code}</p>
              <p dir="ltr" className="text-end text-lg font-semibold">
                <CodeDigits code={account.loginCode} />
              </p>
            </div>
          )}
          <AccountPill account={account} />
        </div>
      )}
      <section aria-labelledby="person-roles" className="flex flex-col gap-2">
        <h2 id="person-roles" className="text-lg font-semibold">
          {peopleStrings.roles}
        </h2>
        <ul className="flex flex-wrap items-center gap-2">
          {[...fixed, ...(account === null || disabled ? held.filter(isManaged) : [])].map(
            (role) => (
              <li key={role} className="rounded-full border border-line-strong px-4 py-1 text-sm">
                {adminStrings.roleNames[role]}
              </li>
            ),
          )}
          {account === null || disabled
            ? null
            : MANAGED_ROLES.map((role) => (
                <li key={role}>
                  <Chip on={held.includes(role)} onClick={changeRole(role)}>
                    {adminStrings.roleNames[role]}
                  </Chip>
                </li>
              ))}
        </ul>
        {onlyRole ? <InlineAlert tone="error">{peopleStrings.lastRole}</InlineAlert> : null}
      </section>
      {account === null || admin ? null : (
        <section aria-labelledby="person-account" className="flex flex-col gap-2">
          <h2 id="person-account" className="text-lg font-semibold">
            {peopleStrings.account}
          </h2>
          {disabled ? (
            <Button block variant="secondary" onClick={open({ kind: 'enable' })}>
              {peopleStrings.enable}
            </Button>
          ) : (
            <>
              <Button block variant="secondary" onClick={open({ kind: 'reset' })}>
                {peopleStrings.newPassword}
              </Button>
              <Button block variant="dangerOutline" onClick={open({ kind: 'disable' })}>
                {peopleStrings.disable}
              </Button>
            </>
          )}
        </section>
      )}
      {action === null ? null : (
        <LazySheet
          load={action.kind === 'reset' ? loadWithSlips : loadSheets}
          sheetProps={{ api, slips, person, action, onEnd: end }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAction(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
    </div>
  );
}

const isManaged = (role: string): role is ManagedRole =>
  (MANAGED_ROLES as readonly string[]).includes(role);
