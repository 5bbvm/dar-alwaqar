// How to reach the center (T3.3, screen 12): its phone, its group, and the group of each child's section. The links
// were checked when they were saved: https only, and the phone in digits.
import type { ReactNode } from 'react';
import { LoadFailure } from '../../features/shell/failure.tsx';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Phone } from '../../ui/icons.ts';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { Child, FamilyState } from './family-data.ts';
import { CARD } from './family-page.tsx';
import { familyStrings as text } from './strings.ts';

const LINK =
  'inline-flex min-h-11 items-center justify-center rounded-card border border-line-strong bg-surface-raised px-4 font-semibold active:bg-surface';

/** Siblings of one section share its card. */
const groupsOf = (children: readonly Child[]) =>
  Map.groupBy(
    children.filter(({ section }) => section?.groupLink),
    ({ section }) => section?.groupLink ?? '',
  );

export function ContactPage({
  state: { family, failure, reload },
}: {
  readonly state: FamilyState;
}) {
  const failed = failure === null ? null : <LoadFailure message={failure} onRetry={reload} />;
  if (family === null) return <div className="mt-4">{failed ?? <Skeleton />}</div>;
  const { contactPhone, groupLink } = family.center;
  const groups = [...groupsOf(family.children)];
  const center = contactPhone !== null || groupLink !== null;
  return (
    <div className="mt-4 flex flex-col gap-4">
      {failed}
      {center || groups.length > 0 ? null : <EmptyState icon={Phone}>{text.noContact}</EmptyState>}
      {center ? (
        <section aria-labelledby="center" className={CARD}>
          <h2 id="center" className="font-semibold">
            {text.center}
          </h2>
          {contactPhone === null ? null : (
            <>
              <p dir="ltr" className="text-end">
                {contactPhone}
              </p>
              <a href={`tel:${contactPhone}`} className={LINK}>
                {text.call}
              </a>
            </>
          )}
          {groupLink === null ? null : <Group to={groupLink}>{text.centerGroup}</Group>}
        </section>
      ) : null}
      {groups.map(([link, siblings], index) => (
        <section key={link} aria-labelledby={`group-${index}`} className={CARD}>
          <h2 id={`group-${index}`} className="font-semibold wrap-anywhere">
            <bdi>{siblings[0]?.section?.name}</bdi>
          </h2>
          <ul className="text-sm text-ink-muted">
            {siblings.map(({ studentId, fullName }) => (
              <li key={studentId} className="wrap-anywhere">
                <bdi>{fullName}</bdi>
              </li>
            ))}
          </ul>
          <Group to={link} describedBy={`group-${index}`}>
            {text.sectionGroup}
          </Group>
        </section>
      ))}
    </div>
  );
}

/** Another site: it learns neither where the link was nor anything about this window. */
const Group = ({
  to,
  describedBy,
  children,
}: {
  readonly to: string;
  readonly describedBy?: string;
  readonly children: ReactNode;
}) => (
  <a
    href={to}
    target="_blank"
    rel="noopener noreferrer"
    aria-describedby={describedBy}
    className={LINK}
  >
    {children}
  </a>
);
