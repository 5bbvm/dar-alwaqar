// The lists of students, parents, teachers and admins, with the search (screens 17 and 18). What a row
// says about notifications joins it with the ticket that brings them.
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
  const { kind, awaiting, withoutGuardian, withoutSection } = view;
  const search = useDelayed(view.search.trim());
  const scope = `people:${kind}:${awaiting ? 'awaiting' : `${withoutSection ? 'none' : ''}:${withoutGuardian ? 'alone' : 'all'}`}`;
  const list = usePagedRead<PeopleList>(
    scope,
    search,
    (offset) =>
      listPeople(api, {
        list: kind,
        search,
        awaitingFirstSignIn: awaiting,
        withoutGuardian,
        withoutSection,
        offset,
      }),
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
  const { ref: listRef, loadMore } = useContinued(
    `${scope}:${search}`,
    people?.length ?? 0,
    'a',
    list.loadMore,
  );
  // Rows kept from an earlier search say nothing about this one.
  const nobody =
    people?.length !== 0 || (awaiting && waiting === 0)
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
                withoutGuardian: false,
                withoutSection: false,
              })
            }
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
            <AccountPill account={account} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
