// A student's section on their page, and the ones before (T1.4, screen 24).
import { addDays } from '@dar-alwaqar/shared';
import { useId } from 'react';
import { formatDay, formatFirstDay, today } from '../../../platform/i18n/days.ts';
import { Button } from '../../../ui/button.tsx';
import type { Stay } from './enrollment-api.ts';
import type { EnrollmentAction } from './enrollment-sheet.tsx';
import { enrollmentStrings } from './strings.ts';

const CARD = 'flex flex-col gap-2 rounded-card border border-line bg-surface-raised p-3';

export function StudentSections({
  stays,
  onAction,
}: {
  readonly stays: readonly Stay[];
  readonly onAction: (action: EnrollmentAction) => void;
}) {
  const id = useId();
  const now = today();
  // At most two: the one that ends today, and the one that starts tomorrow or is still open.
  const present = stays.filter(({ endsOn }) => endsOn === null || endsOn > now).reverse();
  const past = stays.filter(({ endsOn }) => endsOn !== null && endsOn <= now);
  const open = present.find(({ endsOn }) => endsOn === null);
  const [first] = present;
  // A transfer called off by another one back: one section, since the day it began.
  const shown =
    open !== undefined && first !== undefined && first.sectionId === open.sectionId
      ? [{ ...open, startsOn: first.startsOn }]
      : present;
  return (
    <>
      <section aria-labelledby={id} className="flex flex-col gap-2">
        <h2 id={id} className="text-lg font-semibold">
          {enrollmentStrings.section}
        </h2>
        {present.length === 0 ? (
          <p className="text-ink-muted">{enrollmentStrings.none}</p>
        ) : (
          shown.map((stay) => (
            <div key={stay.enrollmentId} className={CARD}>
              <div>
                <bdi className="block font-semibold wrap-anywhere">{stay.sectionName}</bdi>
                <p className="text-sm text-ink-muted">{when(stay, now)}</p>
              </div>
              {open === undefined || stay.enrollmentId !== open.enrollmentId ? null : (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => onAction({ kind: 'transfer', stay: open })}
                  >
                    {enrollmentStrings.transfer}
                  </Button>
                  <Button variant="secondary" onClick={() => onAction({ kind: 'end', stay: open })}>
                    {enrollmentStrings.end}
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
        {open !== undefined ? null : present.length > 0 ? (
          <p className="text-sm text-ink-muted">{enrollmentStrings.againTomorrow}</p>
        ) : (
          <Button block variant="secondary" onClick={() => onAction({ kind: 'enroll' })}>
            {enrollmentStrings.enroll}
          </Button>
        )}
      </section>
      {past.length === 0 ? null : (
        <section aria-labelledby={`${id}-past`} className="flex flex-col gap-2">
          <h2 id={`${id}-past`} className="text-lg font-semibold">
            {enrollmentStrings.past}
          </h2>
          <ul className="flex flex-col gap-2">
            {past.map(({ enrollmentId, sectionName, startsOn, endsOn }) => (
              <li key={enrollmentId} className={CARD}>
                <div>
                  <bdi className="block font-semibold wrap-anywhere">{sectionName}</bdi>
                  <p className="text-sm text-ink-muted">{period(startsOn, endsOn ?? now)}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Since when, from when, or until when a student is in a section. */
export function when(
  { startsOn, endsOn }: { readonly startsOn: string; readonly endsOn: string | null },
  now: string,
): string {
  if (endsOn !== null) return enrollmentStrings.lastDay(formatDay(addDays(endsOn, -1)));
  const day = formatDay(startsOn);
  return startsOn > now ? enrollmentStrings.startsOn(day) : enrollmentStrings.since(day);
}

/** `endsOn` is the first day after; one day alone is written once. */
function period(startsOn: string, endsOn: string): string {
  const last = addDays(endsOn, -1);
  return last === startsOn
    ? formatDay(last)
    : enrollmentStrings.between(formatFirstDay(startsOn, last), formatDay(last));
}
