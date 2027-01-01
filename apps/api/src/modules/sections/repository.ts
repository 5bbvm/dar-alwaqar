// The sections' persistence (T1.2): `sections`, `section_schedule` and `section_teachers`.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import type { Slot } from './model.ts';

export type BatchStatement = SqlStatement;

const SectionRow = z.object({
  id: z.string(),
  name: z.string(),
  gender: z.enum(['male', 'female']),
  groupLink: z.string().nullable(),
  status: z.enum(['active', 'archived']),
  version: z.number().int(),
});
export type Section = z.infer<typeof SectionRow>;
export type SectionFields = Pick<Section, 'name' | 'gender' | 'groupLink'>;

const ScheduleRow = z.object({
  sectionId: z.string(),
  weekday: z.number().int(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
  validFrom: z.string(),
  validTo: z.string().nullable(),
});
export type SectionSlot = z.infer<typeof ScheduleRow>;

const TeacherRow = z.object({ sectionId: z.string(), teacherId: z.string() });
export type SectionTeacher = z.infer<typeof TeacherRow>;

const OtherSlotRow = ScheduleRow.extend({ teacherId: z.string(), sectionName: z.string() });
/** A slot of another section, and the teacher who teaches it. */
export type TeacherSlot = z.infer<typeof OtherSlotRow>;

const SECTION = sql`SELECT id, name, gender, group_link AS groupLink, status, version FROM sections`;
const SLOT = sql`slot.section_id AS sectionId, slot.weekday, slot.starts_minute AS startsMinute,
  slot.ends_minute AS endsMinute, slot.valid_from AS validFrom, slot.valid_to AS validTo`;

export function createSectionsRepository(db: Database) {
  return {
    all: (conditions: readonly SqlStatement[]): SqlStatement =>
      conditions.reduce((left, right) => sql`${left} AND ${right}`),

    /** `sectionId` while the condition holds, else NULL: the audit entry's guard (D-120). */
    sectionWhile: (sectionId: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${sectionId} WHERE ${onlyIf})`,

    unknown: (sectionId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM sections WHERE id = ${sectionId})`,

    activeAtVersion: (sectionId: string, version: number): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM sections
                  WHERE id = ${sectionId} AND status = 'active' AND version = ${version})`,

    /** Active or archived. */
    atVersion: (sectionId: string, version: number): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM sections WHERE id = ${sectionId} AND version = ${version})`,

    active: (sectionId: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM sections WHERE id = ${sectionId} AND status = 'active')`,

    /** No other active section has this name. */
    nameFree: (name: string, sectionId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM sections
                      WHERE status = 'active' AND name = ${name} AND id <> ${sectionId})`,

    teachesNothing: (teacherId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM section_teachers WHERE teacher_id = ${teacherId})`,

    async holds(condition: SqlStatement): Promise<boolean> {
      const row = await db.first(
        sql`SELECT ${condition} AS present`,
        z.object({ present: z.number() }),
      );
      return row?.present === 1;
    },

    find: (sectionId: string): Promise<Section | null> =>
      db.first(sql`${SECTION} WHERE id = ${sectionId}`, SectionRow),

    list: (): Promise<Section[]> => db.all(sql`${SECTION} ORDER BY name, id`, SectionRow),

    /** Every slot the section ever had. */
    slotsOf: (sectionId: string): Promise<SectionSlot[]> =>
      db.all(
        sql`SELECT ${SLOT} FROM section_schedule AS slot WHERE slot.section_id = ${sectionId}
            ORDER BY slot.valid_from`,
        ScheduleRow,
      ),

    /** The slots of every section that have not ended by this day. */
    slotsFrom: (day: string): Promise<SectionSlot[]> =>
      db.all(
        sql`SELECT ${SLOT} FROM section_schedule AS slot
            WHERE slot.valid_to IS NULL OR slot.valid_to > ${day}`,
        ScheduleRow,
      ),

    teachers: (): Promise<SectionTeacher[]> =>
      db.all(
        sql`SELECT section_id AS sectionId, teacher_id AS teacherId FROM section_teachers
            ORDER BY created_at, teacher_id`,
        TeacherRow,
      ),

    teachersOf: (sectionId: string): Promise<SectionTeacher[]> =>
      db.all(
        sql`SELECT section_id AS sectionId, teacher_id AS teacherId FROM section_teachers
            WHERE section_id = ${sectionId} ORDER BY created_at, teacher_id`,
        TeacherRow,
      ),

    /** The sections this teacher is assigned to now, by name. */
    taughtBy: (teacherId: string): Promise<Section[]> =>
      db.all(
        sql`${SECTION} WHERE id IN (SELECT section_id FROM section_teachers WHERE teacher_id = ${teacherId})
            ORDER BY name, id`,
        SectionRow,
      ),

    /** Their slots that had not ended by this day. */
    slotsTaughtBy: (teacherId: string, day: string): Promise<SectionSlot[]> =>
      db.all(
        sql`SELECT ${SLOT} FROM section_schedule AS slot
            WHERE slot.section_id IN (SELECT section_id FROM section_teachers WHERE teacher_id = ${teacherId})
              AND (slot.valid_to IS NULL OR slot.valid_to > ${day})`,
        ScheduleRow,
      ),

    /** What these teachers teach in the other sections, from this day on. */
    otherSlots: (
      teacherIds: readonly string[],
      sectionId: string,
      day: string,
    ): Promise<TeacherSlot[]> =>
      db.all(
        sql`SELECT taught.teacher_id AS teacherId, section.name AS sectionName, ${SLOT}
            FROM section_teachers AS taught
            JOIN sections AS section ON section.id = taught.section_id
            JOIN section_schedule AS slot ON slot.section_id = taught.section_id
            WHERE taught.teacher_id IN (SELECT value FROM json_each(${JSON.stringify(teacherIds)}))
              AND taught.section_id <> ${sectionId}
              AND (slot.valid_to IS NULL OR slot.valid_to > ${day})
            ORDER BY section.name, slot.weekday, slot.starts_minute`,
        OtherSlotRow,
      ),

    create: (id: string, { name, gender, groupLink }: SectionFields, now: number): SqlStatement =>
      sql`INSERT INTO sections (id, name, gender, group_link, status, version, created_at, updated_at)
          VALUES (${id}, ${name}, ${gender}, ${groupLink}, 'active', 1, ${now}, ${now})`,

    update: (id: string, { name, gender, groupLink }: SectionFields, now: number): SqlStatement =>
      sql`UPDATE sections SET name = ${name}, gender = ${gender}, group_link = ${groupLink},
            version = version + 1, updated_at = ${now}
          WHERE id = ${id}`,

    /** Something that belongs to the section changed: whoever still sees the old state is told so. */
    touch: (id: string, now: number): SqlStatement =>
      sql`UPDATE sections SET version = version + 1, updated_at = ${now} WHERE id = ${id}`,

    archive: (id: string, now: number): SqlStatement =>
      sql`UPDATE sections SET status = 'archived', archived_at = ${now}, version = version + 1,
            updated_at = ${now}
          WHERE id = ${id}`,

    /**
     * Ends what is in force today just before `day`, and removes what never started. An edit that had not
     * started may already have ended them on another day: that day is replaced, earlier or later.
     */
    endSchedule: (id: string, today: string, day: string): SqlStatement[] => [
      sql`DELETE FROM section_schedule WHERE section_id = ${id} AND valid_from > ${today}`,
      sql`UPDATE section_schedule SET valid_to = ${day}
          WHERE section_id = ${id} AND (valid_to IS NULL OR valid_to > ${today})`,
    ],

    addSlot: (rowId: string, sectionId: string, slot: Slot, from: string): SqlStatement =>
      sql`INSERT INTO section_schedule
            (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
          VALUES (${rowId}, ${sectionId}, ${slot.weekday}, ${slot.startsMinute},
            ${slot.endsMinute}, ${from}, NULL)`,

    assign: ({ sectionId, teacherId }: SectionTeacher, now: number): SqlStatement =>
      sql`INSERT INTO section_teachers (section_id, teacher_id, created_at)
          VALUES (${sectionId}, ${teacherId}, ${now})`,

    assigned: ({ sectionId, teacherId }: SectionTeacher): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM section_teachers
                  WHERE section_id = ${sectionId} AND teacher_id = ${teacherId})`,

    unassign: ({ sectionId, teacherId }: SectionTeacher): SqlStatement =>
      sql`DELETE FROM section_teachers
          WHERE section_id = ${sectionId} AND teacher_id = ${teacherId}`,

    unassignAll: (sectionId: string): SqlStatement =>
      sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`,

    unassignEverywhere: (teacherId: string): SqlStatement =>
      sql`DELETE FROM section_teachers WHERE teacher_id = ${teacherId}`,

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),
  };
}

export type SectionsRepository = ReturnType<typeof createSectionsRepository>;
