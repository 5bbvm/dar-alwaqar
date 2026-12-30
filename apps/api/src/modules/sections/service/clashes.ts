// One teacher in two sections at one time (T1.2, Q9): a warning the admin may accept, never a rule. So it is
// read before the batch and not again inside it.
import { getPersonNames } from '../../people/index.ts';
import { type Clash, clashing, type DatedSlot } from '../model.ts';
import { createSectionsRepository } from '../repository.ts';
import type { Deps } from './change.ts';

export async function findClashes(
  deps: Deps,
  asked: {
    readonly sectionId: string;
    readonly teacherIds: readonly string[];
    /** What the section meets, or will meet. */
    readonly slots: readonly DatedSlot[];
    readonly today: string;
  },
): Promise<Clash[]> {
  const { sectionId, teacherIds, slots, today } = asked;
  if (teacherIds.length === 0 || slots.length === 0) return [];
  const others = (
    await createSectionsRepository(deps.db).otherSlots(teacherIds, sectionId, today)
  ).filter((other) => slots.some((slot) => clashing(slot, other)));
  if (others.length === 0) return [];
  const people = await getPersonNames(deps, [...new Set(others.map((other) => other.teacherId))]);
  const names = new Map(people.map(({ id, fullName }) => [id, fullName]));
  const clashes = others.map(
    ({ teacherId, sectionName, weekday, startsMinute, endsMinute }): Clash => ({
      teacherId,
      teacherName: names.get(teacherId) ?? '',
      sectionName,
      weekday,
      startsMinute,
      endsMinute,
    }),
  );
  // The other section may have the same hours before and after an edit of its own: said once.
  return [...new Map(clashes.map((clash) => [JSON.stringify(clash), clash])).values()];
}
