// Choosing an existing parent by name (T1.3b), for a student's page and for a new student. Each row names the
// children, which tells two parents of one name apart: a wrong choice would show a child to a stranger.
import { useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { usePagedRead } from '../queries.tsx';
import { nextOffset, rows, SEARCH_MAX_LENGTH, useContinued, useDelayed } from './paging.ts';
import { AccountPill, LoadFailure, ParentName } from './parts.tsx';
import { type ChosenParent, listPeople, type PeopleList } from './people-api.ts';
import { peopleStrings } from './strings.ts';

export function ParentPicker({
  api,
  title,
  taken,
  onChoose,
  onClose,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly title: string;
  /** Already this child's parents: not offered again. */
  readonly taken: readonly string[];
  readonly onChoose: (parent: ChosenParent) => void;
  readonly onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const search = useDelayed(typed.trim());
  const list = usePagedRead<PeopleList>(
    'people:parents:all',
    search,
    (offset) => listPeople(api, { list: 'parents', search, awaitingFirstSignIn: false, offset }),
    nextOffset,
  );
  const { state } = list;
  const found = state.status === 'ready' ? rows(state.data) : null;
  const people = found?.filter(({ personId }) => !taken.includes(personId)) ?? null;
  const { ref, loadMore } = useContinued(search, people?.length ?? 0, 'li button', list.loadMore);
  return (
    <Sheet title={title} onClose={onClose}>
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
          : search !== '' || list.stale
            ? peopleStrings.noMatch
            : found?.length === 0
              ? peopleStrings.empty.parents
              : peopleStrings.noOtherParent}
      </p>
      {people === null || people.length === 0 ? null : (
        <div ref={ref}>
          <ul aria-busy={list.stale || undefined} className="flex flex-col gap-2">
            {people.map(({ personId, fullName, children, account }) => (
              <li key={personId}>
                <button
                  type="button"
                  // A disabled account cannot be linked; it is shown, so nobody wonders where it went.
                  disabled={account?.status !== 'active' || list.stale}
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
      <Button block variant="secondary" onClick={onClose}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}
