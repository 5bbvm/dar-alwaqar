// A parent's children (T3.3): for each the newest class, the next one and the assignment. The grades,
// texts and statuses carry the link in their queries; for the name, the section and the next class it is read again at
// the end. A parent has a few children, so each is read on its own.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { nextSession } from '../../calendar/index.ts';
import { childrenOf, type Enrollment, enrollmentsOf, isChildOf } from '../../enrollment/index.ts';
import { nextAssignment } from '../../evaluation/index.ts';
import { getNamesAndGenders } from '../../people/index.ts';
import { sectionNames, sectionSchedule } from '../../sections/index.ts';
import { readSettings } from '../../settings/index.ts';
import type { Child, Children } from '../model.ts';
import { type Deps, pageOf, type Scope } from './record.ts';

/** How far ahead the next class is looked for: longer than a holiday. */
const DAYS_AHEAD = 60;

/** The section of today, or else the next one; and the next class, which can be in the section after a transfer. */
async function classesOf(
  deps: Deps,
  stays: readonly Enrollment[],
  now: number,
): Promise<Pick<Child, 'section' | 'next'>> {
  const today = centerDate(now);
  const ahead = stays
    .filter(({ endsOn }) => endsOn === null || endsOn > today)
    .sort((one, other) => one.startsOn.localeCompare(other.startsOn));
  let section: Child['section'] = null;
  for (const { sectionId, startsOn, endsOn } of ahead) {
    const found = await sectionSchedule(deps, sectionId);
    if (found === null) continue;
    const { name, groupLink, slots } = found;
    section ??= { name, groupLink };
    const begun = startsOn <= today;
    const from = begun ? today : startsOn;
    const horizon = addDays(today, DAYS_AHEAD);
    // The day a stay ends is no longer in it.
    const to = endsOn !== null && endsOn <= horizon ? addDays(endsOn, -1) : horizon;
    const session = await nextSession(deps, { id: sectionId, slots }, from, to, now);
    if (session !== null) {
      const { heldOn, startsMinute, endsMinute } = session;
      return { section, next: { sectionName: name, heldOn, startsMinute, endsMinute } };
    }
  }
  return { section, next: null };
}

export async function readChildren(
  deps: Deps,
  scope: Scope,
  parentId: string,
  now: number = Date.now(),
): Promise<Children> {
  const [ids, names, { contactPhone, groupLink }] = await Promise.all([
    childrenOf(deps, parentId),
    sectionNames(deps),
    readSettings(deps),
  ]);
  const people = new Map((await getNamesAndGenders(deps, ids)).map((one) => [one.id, one]));
  const children = await Promise.all(
    // Someone erased has no name, and is not shown.
    ids
      .flatMap((id) => people.get(id) ?? [])
      .map(async ({ id, fullName, gender }) => {
        const [page, classes, assignment] = await Promise.all([
          pageOf(deps, scope, parentId, id, names, null, 1),
          enrollmentsOf(deps, id).then((stays) => classesOf(deps, stays, now)),
          nextAssignment(deps, scope, id, isChildOf(deps, id, parentId)),
        ]);
        return {
          studentId: id,
          fullName,
          gender,
          ...classes,
          last: page.sessions[0] ?? null,
          assignment,
        };
      }),
  );
  const still = new Set(await childrenOf(deps, parentId));
  return {
    children: children.filter(({ studentId }) => still.has(studentId)),
    center: { contactPhone, groupLink },
  };
}
