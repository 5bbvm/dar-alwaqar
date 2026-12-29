// The lists of students, parents, teachers and admins, with the search (screens 17 and 18). What a row
// says about sections, children and notifications joins it with the tickets that bring them.
import { useEffect, useRef, useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { EmptyState } from '../../../ui/empty-state.tsx';
import { Users } from '../../../ui/icons.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { PageTitle } from '../page-title.tsx';
import { usePagedRead } from '../queries.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import { AccountPill, Chip, LoadFailure } from './parts.tsx';
import { listPeople, type PeopleKind, type PeopleList } from './people-api.ts';
import { peopleStrings } from './strings.ts';

const KINDS: readonly PeopleKind[] = ['students', 'parents', 'teachers', 'admins'];
/** Typing sends one search, once it pauses. */
export const SEARCH_DELAY_MS = 300;
/** As long as the API takes. */
const SEARCH_MAX_LENGTH = 200;

export interface ListView {
  readonly kind: PeopleKind;
  readonly search: string;
  /** Only accounts nobody has settled in yet. */
  readonly awaiting: boolean;
}

type Person = PeopleList['people'][number];

/** The pages as one list. Someone who moved between two pages while reading shows once. */
function rows(pages: readonly PeopleList[]): Person[] {
  const people = new Map<string, Person>();
  for (const page of pages) for (const person of page.people) people.set(person.personId, person);
  return [...people.values()];
}

/** The offset counts what the server sent, whether or not a row was a repeat. */
function nextOffset(pages: readonly PeopleList[]): number | undefined {
  const sent = pages.reduce((sum, page) => sum + page.people.length, 0);
  const last = pages.at(-1);
  return last === undefined || last.people.length === 0 || sent >= last.total ? undefined : sent;
}

function useDelayed(value: string): string {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return delayed;
}

export function PeopleListPage({
  api,
  view,
  onView,
  onAdd,
  unprinted,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly view: ListView;
  readonly onView: (view: ListView) => void;
  readonly onAdd: () => void;
  /** Login slips of this visit still waiting for the printer. */
  readonly unprinted: number;
}) {
  const { kind, awaiting } = view;
  const search = useDelayed(view.search.trim());
  const scope = `people:${kind}:${awaiting ? 'awaiting' : 'all'}`;
  const list = usePagedRead<PeopleList>(
    scope,
    search,
    (offset) => listPeople(api, { list: kind, search, awaitingFirstSignIn: awaiting, offset }),
    nextOffset,
  );
  const { state } = list;
  const waiting = state.status === 'ready' ? (state.data.at(-1)?.awaitingFirstSignIn ?? 0) : null;
  // The last count stays while the same list loads again, so its button keeps its place and the focus.
  const [counted, setCounted] = useState({ kind, count: 0 });
  useEffect(() => {
    if (waiting !== null) setCounted({ kind, count: waiting });
  }, [kind, waiting]);
  const count = waiting ?? (counted.kind === kind ? counted.count : 0);
  // The last one settled in meanwhile: the filter has nothing left to show, so it goes.
  useEffect(() => {
    if (awaiting && waiting === 0) onView({ ...view, awaiting: false });
  }, [awaiting, waiting, onView, view]);

  const people = state.status === 'ready' ? rows(state.data) : null;
  const listRef = useRef<HTMLDivElement>(null);
  /** After «عرض المزيد», the focus moves to the first new row of that same list. */
  const [continued, setContinued] = useState<{
    list: string;
    from: number;
    button: Element | null;
  } | null>(null);
  const shownList = `${scope}:${search}`;
  const length = people?.length ?? 0;
  useEffect(() => {
    if (continued === null || (continued.list === shownList && length <= continued.from)) return;
    setContinued(null);
    if (continued.list !== shownList) return;
    // Only for someone still waiting there: whoever moved on, to the search for example, stays.
    const { activeElement, body } = document;
    if (activeElement !== null && activeElement !== body && activeElement !== continued.button)
      return;
    listRef.current?.querySelectorAll('a')[continued.from]?.focus();
  }, [continued, shownList, length]);
  const loadMore = (): void => {
    const { activeElement } = document;
    setContinued({
      list: shownList,
      from: length,
      button: activeElement instanceof HTMLButtonElement ? activeElement : null,
    });
    list.loadMore();
  };
  // Rows kept from an earlier search say nothing about this one.
  const nobody =
    people?.length !== 0 || (awaiting && waiting === 0)
      ? null
      : search !== '' || list.stale
        ? 'match'
        : kind;

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <PageTitle>{strings.tabs.people}</PageTitle>
        <Button onClick={onAdd}>{peopleStrings.add}</Button>
      </div>
      {unprinted === 0 ? null : (
        <Link
          to={ADD_PATH}
          className="flex min-h-11 items-center rounded-card border border-line-strong bg-surface-raised px-3 font-semibold text-primary"
        >
          {peopleStrings.unprinted(unprinted)}
        </Link>
      )}
      <TextField
        label={peopleStrings.search}
        placeholder={peopleStrings.searchPlaceholder}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={SEARCH_MAX_LENGTH}
        value={view.search}
        onChange={(event) => onView({ ...view, search: event.target.value })}
      />
      <fieldset aria-label={strings.tabs.people} className="flex flex-wrap gap-2">
        {KINDS.map((option) => (
          <Chip
            key={option}
            on={option === kind}
            onClick={() => onView({ ...view, kind: option, awaiting: false })}
          >
            {peopleStrings.kinds[option]}
          </Chip>
        ))}
      </fieldset>
      {awaiting || count > 0 ? (
        <div>
          <Chip on={awaiting} onClick={() => onView({ ...view, awaiting: !awaiting })}>
            {peopleStrings.awaitingCount(count)}
          </Chip>
        </div>
      ) : null}
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={list.reload} />
      ) : null}
      {/* Always in the page, so a screen reader announces the text when it appears. */}
      <div role="status">
        {nobody === null ? null : (
          <EmptyState icon={Users}>
            {nobody === 'match' || nobody === 'admins'
              ? peopleStrings.noMatch
              : peopleStrings.empty[nobody]}
          </EmptyState>
        )}
      </div>
      {people !== null && people.length > 0 ? (
        <div ref={listRef} aria-busy={list.stale || undefined} className="flex flex-col gap-3">
          <Rows people={people} />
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
        </div>
      ) : null}
    </>
  );
}

function Rows({ people }: { readonly people: readonly Person[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {people.map(({ personId, fullName, account }) => (
        <li key={personId}>
          <Link
            to={`/people/${personId}`}
            className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
          >
            <bdi className="min-w-0 font-semibold wrap-anywhere">{fullName}</bdi>
            <AccountPill account={account} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
