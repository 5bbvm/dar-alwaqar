// Reading the sections (T1.2), for the directory, which adds the names and the students.
import { centerDate } from '@dar-alwaqar/shared';
import { type Timetable, timetable } from '../model.ts';
import {
  type BatchStatement,
  createSectionsRepository,
  type Section,
  type SectionSlot,
} from '../repository.ts';
import type { Deps } from './change.ts';

export interface SectionView extends Section {
  readonly timetable: Timetable;
  /** In the order they were assigned. */
  readonly teacherIds: readonly string[];
}

/** A condition for another module's batch: the section exists and is not archived (T1.4). */
export const activeSection = (deps: Deps, sectionId: string): BatchStatement =>
  createSectionsRepository(deps.db).active(sectionId);

/** The name of every section, archived ones too. */
export async function sectionNames(deps: Deps): Promise<ReadonlyMap<string, string>> {
  const sections = await createSectionsRepository(deps.db).list();
  return new Map(sections.map(({ id, name }) => [id, name]));
}

/** Every section, archived ones too, by name. Three reads, whatever their number. */
export async function listSections(deps: Deps, now: number = Date.now()): Promise<SectionView[]> {
  const repo = createSectionsRepository(deps.db);
  const today = centerDate(now);
  const [sections, slots, teachers] = await Promise.all([
    repo.list(),
    repo.slotsFrom(today),
    repo.teachers(),
  ]);
  const rows = new Map<string, SectionSlot[]>();
  for (const slot of slots) rows.set(slot.sectionId, [...(rows.get(slot.sectionId) ?? []), slot]);
  const taught = new Map<string, string[]>();
  for (const { sectionId, teacherId } of teachers) {
    taught.set(sectionId, [...(taught.get(sectionId) ?? []), teacherId]);
  }
  return sections.map((section) => ({
    ...section,
    timetable: timetable(rows.get(section.id) ?? [], today),
    teacherIds: taught.get(section.id) ?? [],
  }));
}

export async function findSection(
  deps: Deps,
  sectionId: string,
  now: number = Date.now(),
): Promise<SectionView | null> {
  const repo = createSectionsRepository(deps.db);
  const [section, slots, teachers] = await Promise.all([
    repo.find(sectionId),
    repo.slotsOf(sectionId),
    repo.teachersOf(sectionId),
  ]);
  if (section === null) return null;
  return {
    ...section,
    timetable: timetable(slots, centerDate(now), section.status === 'archived'),
    teacherIds: teachers.map(({ teacherId }) => teacherId),
  };
}
