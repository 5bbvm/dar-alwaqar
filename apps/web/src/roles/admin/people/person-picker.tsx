// Choosing an existing person by name: a parent for a student (T1.3b), and an account to make an admin (T1.3c).
// Each row names the children, which tells two parents of one name apart: a wrong choice would show a child to
// a stranger.
import { useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { usePagedRead } from '../queries.tsx';
import {
  type ListedPerson,
  nextOffset,
  rows,
  SEARCH_MAX_LENGTH,
  useContinued,
  useDelayed,
} from './paging.ts';
import { AccountPill, ParentName } from './parts.tsx';
import { type ChosenParent, listPeople, type PeopleList } from './people-api.ts';
import { peopleStrings } from './strings.ts';

export function ParentPicker({
  title,
  onClose,
  ...choice
}: {
  readonly api: Pick<Api, 'request'>;
  readonly title: string;
  /** Already this child's parents: not offered again. */
  readonly taken: readonly string[];
  readonly onChoose: (parent: ChosenParent) => void;
  readonly onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <PersonChoice
        {...choice}
        list="parents"
        nobodyLeft={peopleStrings.noOtherParent}
        // A disabled account cannot be linked; it is shown, so nobody wonders where it went.
        ready={(account) => account.status === 'active'}
      />
      <Button block variant="secondary" onClick={onClose}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}

type Account = NonNullable<ListedPerson['account']>;

export function PersonChoice({
  api,
  list: kind,
  taken,
  nobodyLeft,
  ready,
  onChoose,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly list: 'parents' | 'teachers';
  readonly taken: readonly string[];
  /** Said when everyone found is taken. */
  readonly nobodyLeft: string;
  /** Whether this account can be chosen now; the others are shown, and cannot be pressed. */
  readonly ready: (account: Account) => boolean;
  readonly onChoose: (person: ChosenParent) => void;
}) {
  const [typed, setTyped] = useState('');
  const search = useDelayed(typed.trim());
  const list = usePagedRead<PeopleList>(
    `people:${kind}:all`,
    search,
    (offset) => listPeople(api, { list: kind, search, awaitingFirstSignIn: false, offset }),
    nextOffset,
  );
  const { state } = list;
  const found = state.status === 'ready' ? rows(state.data) : null;
  const people = found?.filter(({ personId }) => !taken.includes(personId)) ?? null;
  const { ref, loadMore } = useContinued(search, people?.length ?? 0, 'li button', list.loadMore);
  return (
    <>
      <TextField
        label={peopleStrings.search}
        placeholder={peopleStrings.searchPlaceholder}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={SEARCH_MAX_LENGTH}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={list.reload} />
      ) : null}
      <p role="status" className="text-ink-muted empty:hidden">
        {people?.length !== 0 || list.more
          ? null
          : found?.length !== 0 && !list.stale
            ? nobodyLeft
            : search !== '' || list.stale
              ? peopleStrings.noMatch
              : peopleStrings.empty[kind]}
      </p>
      {people === null || people.length === 0 ? null : (
        <div ref={ref}>
          <ul aria-busy={list.stale || undefined} className="flex flex-col gap-2">
            {people.map(({ personId, fullName, children, account }) => (
              <li key={personId}>
                <button
                  type="button"
                  disabled={account === null || !ready(account) || list.stale}
                  onClick={() => onChoose({ personId, fullName, children })}
                  className="flex min-h-14 w-full items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2 text-start disabled:text-ink-muted"
                >
                  <ParentName parent={{ personId, fullName, children }} />
                  <AccountPill account={account} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {list.moreFailed === null ? null : (
        <LoadFailure message={list.moreFailed} onRetry={list.more ? loadMore : list.reload} />
      )}
      {list.more && list.moreFailed === null ? (
        <Button
          block
          variant="secondary"
          busy={list.loadingMore}
          busyLabel={strings.shell.loading}
          onClick={loadMore}
        >
          {peopleStrings.more}
        </Button>
      ) : null}
    </>
  );
}
