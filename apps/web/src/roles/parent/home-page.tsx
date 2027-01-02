// The parent's home (T3.3, screen 9): the newest class of a child, the next assignment and the next class.
import { centerDate } from '@dar-alwaqar/shared';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import { Icon } from '../../ui/icon.tsx';
import { BookOpen } from '../../ui/icons.ts';
import type { Child, FamilyState } from './family-data.ts';
import { CARD, ChildPage, ClassEntry } from './family-page.tsx';
import { familyStrings as text } from './strings.ts';

export function HomePage({ state }: { readonly state: FamilyState }) {
  return <ChildPage state={state}>{(child) => <Cards child={child} />}</ChildPage>;
}

function Cards({ child: { last, assignment, next, gender } }: { readonly child: Child }) {
  const lastTitle = <h2 id="last">{text.last}</h2>;
  return (
    <>
      <section aria-labelledby="last" className={CARD}>
        {last === null ? (
          <>
            <div className="font-semibold">{lastTitle}</div>
            <Nothing>{text.noLast}</Nothing>
          </>
        ) : (
          <ClassEntry entry={last} gender={gender} title={lastTitle} />
        )}
      </section>
      <section aria-labelledby="assignment" className={CARD}>
        <h2 id="assignment" className="flex items-center gap-2 font-semibold">
          <Icon icon={BookOpen} />
          {text.assignment}
        </h2>
        {assignment === null ? <Nothing>{text.noAssignment}</Nothing> : null}
        {assignment !== null && assignment.text === null ? (
          <Nothing>{text.assignmentUnavailable}</Nothing>
        ) : null}
        {assignment?.text ? (
          <p dir="auto" className="text-lg whitespace-pre-line wrap-anywhere">
            {assignment.text}
          </p>
        ) : null}
        {assignment === null ? null : (
          <p className="text-sm text-ink-muted">
            {text.since(weekdayAndDay(centerDate(assignment.givenAt)))}
          </p>
        )}
      </section>
      <section aria-labelledby="next" className={CARD}>
        <h2 id="next" className="font-semibold">
          {text.next}
        </h2>
        {next === null ? (
          <Nothing>{text.noNext}</Nothing>
        ) : (
          <>
            <p>
              {weekdayAndDay(next.heldOn)}، {formatMinute(next.startsMinute)}
            </p>
            <p className="text-sm text-ink-muted wrap-anywhere">
              <bdi>{next.sectionName}</bdi>
            </p>
          </>
        )}
      </section>
    </>
  );
}

const Nothing = ({ children }: { readonly children: string }) => (
  <p className="text-ink-muted">{children}</p>
);
