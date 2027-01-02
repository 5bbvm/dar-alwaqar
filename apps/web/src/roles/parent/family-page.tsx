// What the parent's pages share (T3.3): the states before and without an answer, the choice between children, and one
// class of a child. The shell shows the heading.
import type { ReactNode } from 'react';
import { LoadFailure } from '../../features/shell/failure.tsx';
import { weekdayAndDay } from '../../platform/i18n/days.ts';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Users } from '../../ui/icons.ts';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { Child, Entry, FamilyState } from './family-data.ts';
import { familyStrings as text } from './strings.ts';

export const CARD = 'flex flex-col gap-2 rounded-card border border-line bg-surface-raised p-4';

/** A page about the child that is chosen. */
export function ChildPage({
  state: { family, failure, child, choose, reload },
  children,
}: {
  readonly state: FamilyState;
  readonly children: (child: Child) => ReactNode;
}) {
  const failed = failure === null ? null : <LoadFailure message={failure} onRetry={reload} />;
  if (family === null) return <div className="mt-4">{failed ?? <Skeleton />}</div>;
  return (
    <div className="mt-4 flex flex-col gap-4">
      {failed}
      {child === null ? (
        <EmptyState icon={Users}>{text.noChildren}</EmptyState>
      ) : (
        <>
          <Choice siblings={family.children} child={child} choose={choose} />
          {children(child)}
        </>
      )}
    </div>
  );
}

function Choice({
  siblings,
  child,
  choose,
}: {
  readonly siblings: readonly Child[];
  readonly child: Child;
  readonly choose: FamilyState['choose'];
}) {
  // One child needs no choice, but the page says whose it is.
  if (siblings.length === 1) {
    return (
      <p className="text-lg font-semibold wrap-anywhere">
        <bdi>{child.fullName}</bdi>
      </p>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; these are buttons.
    <div role="group" aria-label={text.children} className="flex flex-wrap gap-2">
      {siblings.map(({ studentId, fullName }) => (
        <button
          key={studentId}
          type="button"
          aria-pressed={studentId === child.studentId}
          onClick={() => choose(studentId)}
          className="min-h-11 min-w-11 rounded-full border border-line-strong bg-surface-raised px-4 text-start wrap-anywhere aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-ink"
        >
          <bdi>{fullName}</bdi>
        </button>
      ))}
    </div>
  );
}

const SUBJECTS = ['memorization', 'tajweed', 'behavior'] as const;

/** A card's first line: what it is, and the status beside it. */
function StatusLine({
  title,
  status,
  gender,
}: {
  readonly title: ReactNode;
  readonly status: Entry['status'];
  readonly gender: Child['gender'];
}) {
  const tone =
    status === 'absent'
      ? 'border-danger text-danger'
      : status === 'present'
        ? 'border-primary text-primary'
        : 'border-line-strong';
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 font-semibold">{title}</div>
      <span className={`shrink-0 rounded-full border px-3 py-0.5 text-sm ${tone}`}>
        {text.statuses[status][gender]}
      </span>
    </div>
  );
}

/** One class: the day, the section, the grades that were given, and the note. A card's title goes before the day. */
export function ClassEntry({
  entry: { status, heldOn, sectionName, evaluation },
  gender,
  title,
}: {
  readonly entry: Entry;
  readonly gender: Child['gender'];
  readonly title?: ReactNode;
}) {
  const day = weekdayAndDay(heldOn);
  const grades = SUBJECTS.flatMap((subject) => {
    const grade = text.grades[(evaluation?.[subject] ?? 0) - 1];
    return grade === undefined ? [] : [{ subject, grade }];
  });
  const missed = status === 'absent' || status === 'excused';
  return (
    <>
      <StatusLine title={title ?? day} status={status} gender={gender} />
      <p className="text-sm text-ink-muted wrap-anywhere">
        {title === undefined ? null : `${day} · `}
        <bdi>{sectionName}</bdi>
      </p>
      {grades.length === 0 ? null : (
        <p>
          {grades.map(({ subject, grade }, index) => (
            <span key={subject}>
              {index === 0 ? null : ' · '}
              {text.subjects[subject]}: <b className="font-semibold">{grade}</b>
            </span>
          ))}
        </p>
      )}
      {evaluation === null && !missed ? (
        <p className="text-sm text-ink-muted">{text.noEvaluation}</p>
      ) : null}
      {evaluation?.note ? (
        <p dir="auto" className="whitespace-pre-line wrap-anywhere">
          {evaluation.note}
        </p>
      ) : null}
      {evaluation?.noteUnavailable ? (
        <p className="text-sm text-ink-muted">{text.noteUnavailable}</p>
      ) : null}
    </>
  );
}
