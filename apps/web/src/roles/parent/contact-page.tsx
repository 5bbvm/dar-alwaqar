// How to reach the center (T3.3, screen 12): its phone, its group, and the group of each child's section. The links
// were checked when they were saved: https only, and the phone in digits.
import type { ReactNode } from 'react';
import { LoadFailure } from '../../features/shell/failure.tsx';
import { isolate } from '../../platform/i18n/format.ts';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Phone, Users } from '../../ui/icons.ts';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { Child, FamilyState } from './family-data.ts';
import { CARD } from './family-page.tsx';
import { familyStrings as text } from './strings.ts';

const LINK =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-card px-4 font-semibold';
const PRIMARY = `${LINK} bg-primary text-primary-ink active:brightness-90`;
const SECONDARY = `${LINK} border border-line-strong bg-surface-raised active:bg-surface`;

/** Siblings of one section share its card. Two sections can have one link, and each has its own card. */
function groupsOf(children: readonly Child[]) {
  const groups = new Map<string, { name: string; link: string; names: string[] }>();
  for (const { fullName, section } of children) {
    if (section === null || section.groupLink === null) continue;
    const { name, groupLink: link } = section;
    const key = JSON.stringify([name, link]);
    const group = groups.get(key) ?? { name, link, names: [] };
    group.names.push(fullName);
    groups.set(key, group);
  }
  return [...groups];
}

export function ContactPage({
  state: { family, failure, reload },
}: {
  readonly state: FamilyState;
}) {
  const failed = failure === null ? null : <LoadFailure message={failure} onRetry={reload} />;
  if (family === null) return <div className="mt-4">{failed ?? <Skeleton />}</div>;
  const { contactPhone, groupLink } = family.center;
  const groups = groupsOf(family.children);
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
            <a href={`tel:${contactPhone}`} className={PRIMARY}>
              <Icon icon={Phone} />
              {text.call}
            </a>
          )}
          {groupLink === null ? null : <Group to={groupLink}>{text.centerGroup}</Group>}
        </section>
      ) : null}
      {groups.map(([key, { name, link, names }], index) => (
        <section key={key} aria-labelledby={`group-${index}`} className={CARD}>
          <h2 id={`group-${index}`} className="font-semibold wrap-anywhere">
            <bdi>{name}</bdi> · {names.map(isolate).join('، ')}
          </h2>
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
    className={SECONDARY}
  >
    <Icon icon={Users} />
    {children}
  </a>
);
