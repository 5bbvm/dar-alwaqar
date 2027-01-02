// The lists of students, parents, teachers and admins, with the search (screens 17 and 18).
import { useEffect, useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { PageTitle } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { EmptyState } from '../../../ui/empty-state.tsx';
import { Users } from '../../../ui/icons.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { usePagedRead } from '../queries.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import {
  type ListedPerson,
  nextOffset,
  rows,
  SEARCH_MAX_LENGTH,
  useContinued,
  useDelayed,
} from './paging.ts';
import { AccountPill, Children, Chip } from './parts.tsx';
import { listPeople, type PeopleKind, type PeopleList } from './people-api.ts';
import { peopleStrings } from './strings.ts';

const KINDS: readonly PeopleKind[] = ['students', 'parents', 'teachers', 'admins'];
export interface ListView {
  readonly kind: PeopleKind;
  readonly search: string;
  /** Only accounts nobody has settled in yet. */
  readonly awaiting: boolean;
  /** Only parents in ordinary use without notifications. Nobody is in both, so one filter at a time. */
  readonly withoutPush: boolean;
  /** Only students linked to no parent. */
  readonly withoutGuardian: boolean;
  /** Only students in no section. */
  readonly withoutSection: boolean;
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
  const { kind, awaiting, withoutPush, withoutGuardian, withoutSection } = view;
  const search = useDelayed(view.search.trim());
  const scope = `people:${kind}:${awaiting ? 'awaiting' : withoutPush ? 'silent' : `${withoutSection ? 'none' : ''}:${withoutGuardian ? 'alone' : 'all'}`}`;
  const list = usePagedRead<PeopleList>(
    scope,
    search,
    (offset) =>
      listPeople(api, {
        list: kind,
        search,
        awaitingFirstSignIn: awaiting,
        // Only when it is asked for: a server from before it refuses a field it does not know.
        ...(withoutPush ? { withoutPush } : {}),
        withoutGuardian,
        withoutSection,
        offset,
      }),
    nextOffset,
  );
  const { state } = list;
  const last = state.status === 'ready' ? state.data.at(-1) : undefined;
  const waiting = useCount(kind, last?.awaitingFirstSignIn);
  const silent = useCount(kind, last?.withoutPush);
  // The last one settled in meanwhile: the filter has nothing left to show, so it goes.
  const spent =
    (awaiting && last?.awaitingFirstSignIn === 0) || (withoutPush && last?.withoutPush === 0);
  useEffect(() => {
    if (spent) onView({ ...view, awaiting: false, withoutPush: false });
  }, [spent, onView, view]);

  const people = state.status === 'ready' ? rows(state.data) : null;
  const { ref: listRef, loadMore } = useContinued(
    `${scope}:${search}`,
    people?.length ?? 0,
    'a',
    list.loadMore,
  );
  // Rows kept from an earlier search say nothing about this one.
  const nobody =
    people?.length !== 0 || spent
      ? null
      : search !== '' || list.stale || withoutGuardian || withoutSection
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
            onClick={() =>
              onView({
                ...view,
                kind: option,
                awaiting: false,
                withoutPush: false,
                withoutGuardian: false,
                withoutSection: false,
              })
            }
          >
            {peopleStrings.kinds[option]}
          </Chip>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {withoutPush || silent > 0 ? (
          <Chip
            on={withoutPush}
            onClick={() => onView({ ...view, withoutPush: !withoutPush, awaiting: false })}
          >
            {peopleStrings.withoutPushCount(silent)}
          </Chip>
        ) : null}
        {awaiting || waiting > 0 ? (
          <Chip
            on={awaiting}
            onClick={() => onView({ ...view, awaiting: !awaiting, withoutPush: false })}
          >
            {peopleStrings.awaitingCount(waiting)}
          </Chip>
        ) : null}
      </div>
      {kind === 'students' ? (
        <div className="flex flex-wrap gap-2">
          <Chip
            on={withoutSection}
            onClick={() => onView({ ...view, withoutSection: !withoutSection })}
          >
            {enrollmentStrings.none}
          </Chip>
          <Chip
            on={withoutGuardian}
            onClick={() => onView({ ...view, withoutGuardian: !withoutGuardian })}
          >
            {peopleStrings.withoutGuardian}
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
          <Rows people={people} students={kind === 'students'} />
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

/** The last count stays while the same list loads again, so its button keeps its place and the focus. */
function useCount(kind: PeopleKind, count: number | undefined): number {
  const [kept, setKept] = useState({ kind, count: 0 });
  useEffect(() => {
    if (count !== undefined) setKept({ kind, count });
  }, [kind, count]);
  return count ?? (kept.kind === kind ? kept.count : 0);
}

function Rows({
  people,
  students,
}: {
  readonly people: readonly ListedPerson[];
  readonly students: boolean;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {people.map(({ personId, fullName, children, section, account }) => (
        <li key={personId}>
          <Link
            to={`/people/${personId}`}
            className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
          >
            <span className="min-w-0">
              <bdi className="block font-semibold wrap-anywhere">{fullName}</bdi>
              <Children names={children} />
              {students ? (
                <span className="block text-sm text-ink-muted wrap-anywhere">
                  {section === null ? enrollmentStrings.none : <bdi>{section}</bdi>}
                </span>
              ) : null}
            </span>
            {students && section === null ? (
              <span className="shrink-0 rounded-full border border-line-strong px-3 py-0.5 text-sm text-ink-muted">
                {enrollmentStrings.needsSection}
              </span>
            ) : null}
            <AccountPill account={account} withoutPush={account?.withoutPush} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
