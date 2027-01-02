// One person's page (screens 24 and 27): who they are, their login code and roles, and what an admin may
// change, with a student's section and parents, and a parent's children and whether the notifications reach them.
import { useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { Link, useRouter } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import type { EnrollmentAction } from '../enrollment/enrollment-sheet.tsx';
import { StudentSections } from '../enrollment/student-sections.tsx';
import { useRead } from '../queries.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import type { AccountAction, AccountEnd } from './account-sheets.tsx';
import type { GuardianAction } from './guardian-sheets.tsx';
import { AccountPill, Chip, CodeDigits } from './parts.tsx';
import {
  MANAGED_ROLES,
  type ManagedRole,
  type PersonPage as Person,
  type Relative,
  readPerson,
} from './people-api.ts';
import { peopleStrings } from './strings.ts';

const loadEnrollment = () => loadChunk(() => import('../enrollment/enrollment-sheet.tsx'));
const loadGuardians = () => loadChunk(() => import('./guardian-sheets.tsx'));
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
  self,
  onAdminRenamed,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly slips: SlipStore;
  readonly personId: string;
  /** The admin's own page: a change of roles signs them out. */
  readonly self: boolean;
  /** The admins' names are shown elsewhere too. */
  readonly onAdminRenamed: () => void;
  readonly onChunkFailure: () => boolean;
}) {
  const history = useRouter();
  const toast = useToast();
  const { state, reload } = useRead<Person>(`person:${personId}`, () => readPerson(api, personId));
  const [action, setAction] = useState<AccountAction | null>(null);
  const [guardianAction, setGuardianAction] = useState<GuardianAction | null>(null);
  const [enrollment, setEnrollment] = useState<EnrollmentAction | null>(null);
  const [keptRole, setKeptRole] = useState<string | null>(null);
  const pageRef = useKeptFocus(state.status === 'ready' ? state.data : null);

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
  const { fullName, student, guardians, children, account } = person;
  const held = account?.roles ?? [];
  const admin = held.includes('admin');
  const disabled = account?.status === 'disabled';
  // Not changed here: a student's file, and the admin role.
  const fixed = [
    ...(student && !held.includes('student') ? (['student'] as const) : []),
    ...held.filter((role) => role === 'admin' || role === 'student'),
  ];

  const open = (next: AccountAction) => (): void => {
    setKeptRole(null);
    setAction(next);
  };
  const changeRole = (role: ManagedRole) => (): void => {
    if (!held.includes(role)) open({ kind: 'grant', role })();
    else if (held.length < 2) setKeptRole(peopleStrings.lastRole);
    else if (role === 'parent' && children.length > 0) setKeptRole(peopleStrings.linkedRole);
    else open({ kind: 'revoke', role })();
  };
  const end = (how: AccountEnd): void => {
    setAction(null);
    setGuardianAction(null);
    setEnrollment(null);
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
      {account === null || account.push === null ? null : (
        <p className="text-sm text-ink-muted">
          {account.push ? peopleStrings.pushOn : peopleStrings.withoutPush}
        </p>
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
        {keptRole === null ? null : <InlineAlert tone="error">{keptRole}</InlineAlert>}
      </section>
      {student ? <StudentSections stays={person.enrollments} onAction={setEnrollment} /> : null}
      {student ? (
        <section aria-labelledby="person-guardians" className="flex flex-col gap-2">
          <h2 id="person-guardians" className="text-lg font-semibold">
            {peopleStrings.guardians}
          </h2>
          {guardians.length === 0 ? null : (
            <ul className="flex flex-col gap-2">
              {guardians.map((parent) => (
                <li
                  key={parent.personId}
                  className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-1"
                >
                  <PersonLink person={parent} />
                  <Button
                    variant="quiet"
                    className="shrink-0"
                    aria-label={peopleStrings.unlinkNamed(isolate(parent.fullName))}
                    onClick={() => setGuardianAction({ unlink: parent })}
                  >
                    {peopleStrings.unlink}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button block variant="secondary" onClick={() => setGuardianAction({ unlink: null })}>
            {peopleStrings.linkParent}
          </Button>
        </section>
      ) : null}
      {children.length === 0 ? null : (
        <section aria-labelledby="person-children" className="flex flex-col gap-2">
          <h2 id="person-children" className="text-lg font-semibold">
            {peopleStrings.children}
          </h2>
          <ul className="flex flex-col gap-2">
            {children.map((child) => (
              <li
                key={child.personId}
                className="rounded-card border border-line bg-surface-raised px-3 py-1"
              >
                <PersonLink person={child} />
              </li>
            ))}
          </ul>
        </section>
      )}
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
      {enrollment === null ? null : (
        <LazySheet
          load={loadEnrollment}
          sheetProps={{ api, student: person, action: enrollment, onEnd: end }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setEnrollment(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
      {guardianAction === null ? null : (
        <LazySheet
          load={loadGuardians}
          sheetProps={{ api, student: person, action: guardianAction, onEnd: end }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setGuardianAction(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
      {action === null ? null : (
        <LazySheet
          load={action.kind === 'reset' ? loadWithSlips : loadSheets}
          sheetProps={{ api, slips, person, self, action, onEnd: end }}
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

function PersonLink({ person }: { readonly person: Relative }) {
  return (
    <Link
      to={`/people/${person.personId}`}
      className="flex min-h-11 min-w-0 flex-1 items-center font-semibold"
    >
      <bdi className="min-w-0 wrap-anywhere">{person.fullName}</bdi>
    </Link>
  );
}

const isManaged = (role: string): role is ManagedRole =>
  (MANAGED_ROLES as readonly string[]).includes(role);
