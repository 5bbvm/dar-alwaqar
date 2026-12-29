// One person's page (screens 24 and 27): who they are, their login code and roles. The actions, the
// children, the section and the notifications join it with their own tickets.

import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { PageTitle } from '../page-title.tsx';
import { useRead } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import { AccountPill, LoadFailure } from './parts.tsx';
import { type PersonPage as Person, readPerson } from './people-api.ts';
import { peopleStrings } from './strings.ts';

/** In two groups, as the slip prints it; read out digit by digit. */
function LoginCode({ code }: { readonly code: string }) {
  return (
    <p dir="ltr" className="text-end text-lg font-semibold">
      <span aria-hidden="true">{code.replace(/(.{4})(?=.)/g, '$1 ')}</span>
      <span className="sr-only">{[...code].join(' ')}</span>
    </p>
  );
}

export function PersonPage({
  api,
  personId,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly personId: string;
}) {
  const { state, reload } = useRead<Person>(`person:${personId}`, () => readPerson(api, personId));
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return (
      <>
        <PageTitle>{strings.tabs.people}</PageTitle>
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      </>
    );
  }
  const { fullName, student, account } = state.data;
  const roles = [...(student ? (['student'] as const) : []), ...(account?.roles ?? [])];
  return (
    <>
      <PageTitle>
        <bdi>{fullName}</bdi>
      </PageTitle>
      {account === null ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3 empty:hidden">
          {account.loginCode === null ? null : (
            <div className="flex-1 rounded-card border border-line bg-surface-raised p-3">
              <p className="text-sm text-ink-muted">{strings.login.code}</p>
              <LoginCode code={account.loginCode} />
            </div>
          )}
          <AccountPill account={account} />
        </div>
      )}
      <section aria-labelledby="person-roles" className="flex flex-col gap-2">
        <h2 id="person-roles" className="text-lg font-semibold">
          {peopleStrings.roles}
        </h2>
        <ul className="flex flex-wrap gap-2">
          {roles.map((role) => (
            <li key={role} className="rounded-full border border-line-strong px-4 py-1 text-sm">
              {adminStrings.roleNames[role]}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
