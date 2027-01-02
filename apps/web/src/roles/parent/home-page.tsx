// The parent's home (T3.3, screen 9): the newest class of a child, the next assignment and the next class.
import { centerDate } from '@dar-alwaqar/shared';
import type { ReactNode } from 'react';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import type { Child, FamilyState } from './family-data.ts';
import { CARD, ChildPage, ClassEntry } from './family-page.tsx';
import { familyStrings as text } from './strings.ts';

export function HomePage({ state }: { readonly state: FamilyState }) {
  return <ChildPage state={state}>{(child) => <Cards child={child} />}</ChildPage>;
}

function Cards({ child: { last, assignment, next, gender } }: { readonly child: Child }) {
  return (
    <>
      <Card id="last" title={text.last}>
        {last === null ? (
          <Nothing>{text.noLast}</Nothing>
        ) : (
          <ClassEntry entry={last} gender={gender} />
        )}
      </Card>
      <Card id="assignment" title={text.assignment}>
        {assignment === null ? (
          <Nothing>{text.noAssignment}</Nothing>
        ) : (
          <>
            {assignment.text === null ? (
              <Nothing>{text.assignmentUnavailable}</Nothing>
            ) : (
              <p dir="auto" className="whitespace-pre-line wrap-anywhere">
                {assignment.text}
              </p>
            )}
            <p className="text-sm text-ink-muted">
              {text.since(weekdayAndDay(centerDate(assignment.givenAt)))}
            </p>
          </>
        )}
      </Card>
      <Card id="next" title={text.next}>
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
      </Card>
    </>
  );
}

function Card({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-sm font-semibold text-ink-muted">
        {title}
      </h2>
      {children}
    </section>
  );
}

const Nothing = ({ children }: { readonly children: string }) => (
  <p className="text-ink-muted">{children}</p>
);
