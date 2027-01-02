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

export interface ListedSection extends SectionView {
  /** Its dated slots that have not ended by today, for the calendar (T1.5). */
  readonly slots: readonly SectionSlot[];
}

/** A condition for another module's batch: the section exists and is not archived (T1.4). */
export const activeSection = (deps: Deps, sectionId: string): BatchStatement =>
  createSectionsRepository(deps.db).active(sectionId);

/** A section's version and every slot it ever had, or null (T2.1). */
export async function sectionSchedule(
  deps: Deps,
  sectionId: string,
): Promise<
  | (Pick<Section, 'name' | 'status' | 'version' | 'groupLink'> & { readonly slots: SectionSlot[] })
  | null
> {
  const repo = createSectionsRepository(deps.db);
  // The section first: a change between the two readings then shows in the batch's version check.
  const section = await repo.find(sectionId);
  if (section === null) return null;
  const { name, status, version, groupLink } = section;
  return { name, status, version, groupLink, slots: await repo.slotsOf(sectionId) };
}

/** A condition for another module's batch: nothing about the section changed since this version. */
export const sectionAtVersion = (deps: Deps, sectionId: string, version: number): BatchStatement =>
  createSectionsRepository(deps.db).atVersion(sectionId, version);

/** For another module's batch: something of the section changed that a schedule edit must have seen. */
export const touchSection = (deps: Deps, sectionId: string, now: number): BatchStatement =>
  createSectionsRepository(deps.db).touch(sectionId, now);

/** The name of every section, archived ones too. */
export async function sectionNames(deps: Deps): Promise<ReadonlyMap<string, string>> {
  const sections = await createSectionsRepository(deps.db).list();
  return new Map(sections.map(({ id, name }) => [id, name]));
}

/** Every section, archived ones too, by name. Three reads, whatever their number. */
export async function listSections(deps: Deps, now: number = Date.now()): Promise<ListedSection[]> {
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
    slots: rows.get(section.id) ?? [],
    teacherIds: taught.get(section.id) ?? [],
  }));
}

/** Every section by name, archived ones too, with the slots that had not ended by this day (T2.3). Two reads. */
export async function sectionsSince(
  deps: Deps,
  from: string,
): Promise<(Pick<Section, 'id' | 'name'> & { readonly slots: readonly SectionSlot[] })[]> {
  const repo = createSectionsRepository(deps.db);
  const [sections, slots] = await Promise.all([repo.list(), repo.slotsFrom(from)]);
  const ofSection = Map.groupBy(slots, ({ sectionId }) => sectionId);
  return sections.map(({ id, name }) => ({ id, name, slots: ofSection.get(id) ?? [] }));
}

/** A teacher's sections by name, each with its slots from this day on (T2.2). Two reads. */
export async function sectionsTaughtBy(
  deps: Deps,
  teacherId: string,
  from: string,
): Promise<(Pick<Section, 'id' | 'name'> & { readonly slots: readonly SectionSlot[] })[]> {
  const repo = createSectionsRepository(deps.db);
  const [sections, slots] = await Promise.all([
    repo.taughtBy(teacherId),
    repo.slotsTaughtBy(teacherId, from),
  ]);
  return sections.map(({ id, name }) => ({
    id,
    name,
    slots: slots.filter(({ sectionId }) => sectionId === id),
  }));
}

/** A condition: this teacher is assigned to this section now (T2.2). A teacher's every access asks it. */
export const teachesSection = (deps: Deps, sectionId: string, teacherId: string): BatchStatement =>
  createSectionsRepository(deps.db).assigned({ sectionId, teacherId });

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
