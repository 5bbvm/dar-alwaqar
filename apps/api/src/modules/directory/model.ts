// The directory's contract (T1.3a).

import { ROLES } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

export const LISTS = ['students', 'parents', 'teachers', 'admins'] as const;
/** The furthest a list is paged: far beyond the centre's size, and it keeps the number safe. */
const MAX_OFFSET = 10_000;

/** A weekly meeting, in minutes from midnight; the sections' own shape (a model imports no other module). */
const SlotSchema = z.object({
  weekday: z.number().int(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
});

/**
 * The text travels in the body, never in the address: a child's name must not reach a log of
 * addresses.
 */
export const ListPeopleRequestSchema = z
  .strictObject({
    list: z.enum(LISTS),
    search: z.string().max(200),
    /** Only accounts that nobody has settled in yet. Students have no accounts, so it finds none. */
    awaitingFirstSignIn: z.boolean(),
    /** Only students linked to no parent; the other lists ignore it. */
    withoutGuardian: z.boolean().optional(),
    /** Only students in no section, today or from tomorrow; the other lists ignore it. */
    withoutSection: z.boolean().optional(),
    /** Only parents in ordinary use without notifications on a phone; the other lists ignore it. */
    withoutPush: z.boolean().optional(),
    offset: z.number().int().min(0).max(MAX_OFFSET),
  })
  .openapi('ListPeopleRequest');
export type ListPeopleRequest = z.infer<typeof ListPeopleRequestSchema>;

export const PeopleListSchema = z
  .object({
    /** How many match, over every page. */
    total: z.number().int(),
    /** How many of the whole list are awaiting their first sign-in, whatever the search. */
    awaitingFirstSignIn: z.number().int(),
    /** How many parents of the whole list the filter `withoutPush` finds, whatever the search; 0 in the others. */
    withoutPush: z.number().int(),
    people: z.array(
      z.object({
        personId: z.string(),
        fullName: z.string(),
        /** A parent's children, in the order they were linked; empty in the other lists. */
        children: z.array(z.string()),
        /** A student's section: today's, or the one they start in tomorrow. */
        section: z.string().nullable(),
        /** Null for a student: no account in the first release. */
        account: z
          .object({
            status: z.enum(['active', 'disabled']),
            awaitingFirstSignIn: z.boolean(),
            /** A parent in ordinary use without notifications; false in the other lists. */
            withoutPush: z.boolean(),
          })
          .nullable(),
      }),
    ),
  })
  .openapi('PeopleList');
export type PeopleList = z.infer<typeof PeopleListSchema>;

export const SameNameRequestSchema = z
  .strictObject({ fullName: z.string().min(1).max(200) })
  .openapi('SameNameRequest');

export const SameNameSchema = z
  .object({
    people: z.array(
      z.object({
        personId: z.string(),
        fullName: z.string(),
        student: z.boolean(),
        /** The names of their children: what tells two parents of one name apart. */
        children: z.array(z.string()),
        roles: z.array(z.enum(ROLES)),
      }),
    ),
  })
  .openapi('SameName');
export type SameName = z.infer<typeof SameNameSchema>;

export const PersonParamsSchema = z.object({ personId: z.string().regex(/^[0-9a-f]{32}$/) });

export const SectionParamsSchema = z.object({ sectionId: z.string().regex(/^[0-9a-f]{32}$/) });

const TimetableSchema = z.object({
  /** The weekly meetings in force today; on an archived section's own page, its last ones. 0 is Sunday. */
  current: z.array(SlotSchema),
  /** What replaces them from a later day on. */
  upcoming: z.object({ from: z.string(), slots: z.array(SlotSchema) }).nullable(),
  /** The first day an edit may start, `YYYY-MM-DD` at the center. */
  earliestStart: z.string(),
});
/** A stay in a section: `endsOn` is the first day after it, null while it is open. */
const stay = { startsOn: z.string(), endsOn: z.string().nullable() };
const sectionFields = {
  sectionId: z.string(),
  name: z.string(),
  gender: z.enum(['male', 'female']),
  status: z.enum(['active', 'archived']),
  timetable: TimetableSchema,
};

export const SectionListSchema = z
  .object({
    /** Every section, archived ones too, by name. */
    sections: z.array(
      z.object({
        ...sectionFields,
        teachers: z.number().int(),
        /** Who is in it today. */
        students: z.number().int(),
      }),
    ),
  })
  .openapi('SectionList');
export type SectionList = z.infer<typeof SectionListSchema>;

export const SectionPageSchema = z
  .object({
    ...sectionFields,
    groupLink: z.string().nullable(),
    /** The version a change is made from (D-120). */
    version: z.number().int(),
    teachers: z.array(z.object({ personId: z.string(), fullName: z.string() })),
    /** Who is in it today or from tomorrow, by name. */
    students: z.array(z.object({ personId: z.string(), fullName: z.string(), ...stay })),
  })
  .openapi('SectionPage');
export type SectionPage = z.infer<typeof SectionPageSchema>;

export const AdminHomeSchema = z
  .object({
    /** When the answer was made, so a device with a wrong clock still knows what has begun. */
    now: z.number().int(),
    /** Students in a section, today or from tomorrow. */
    enrolledStudents: z.number().int(),
    /** The students the list's own filter finds: in no section, today or from tomorrow. */
    studentsWithoutSection: z.number().int(),
    /** As many as in the lists, disabled accounts included. */
    parents: z.number().int(),
    teachers: z.number().int(),
    /** Those not archived. */
    activeSections: z.number().int(),
    today: z.object({
      /** `YYYY-MM-DD` at the center. */
      day: z.string(),
      /** The closure's name, if the center is closed. */
      closure: z.string().nullable(),
      /** By their start, then by the section's name. */
      sessions: z.array(
        z.object({
          sectionId: z.string(),
          sectionName: z.string(),
          startsMinute: z.number().int(),
          endsMinute: z.number().int(),
          cancelled: z.boolean(),
          /** Its attendance was submitted (T2.2), and how many were absent. */
          submitted: z.boolean(),
          absent: z.number().int(),
          teachers: z.array(z.string()),
        }),
      ),
    }),
  })
  .openapi('AdminHome');
export type AdminHome = z.infer<typeof AdminHomeSchema>;

const RelativeSchema = z.object({ personId: z.string(), fullName: z.string() });

export const PersonPageSchema = z
  .object({
    personId: z.string(),
    fullName: z.string(),
    gender: z.enum(['male', 'female']),
    /** The version a correction is made from (D-120). */
    version: z.number().int(),
    student: z.boolean(),
    /** A student's parents. */
    guardians: z.array(RelativeSchema),
    /** A parent's children. */
    children: z.array(RelativeSchema),
    /** A student's sections, the newest first. */
    enrollments: z.array(
      z.object({
        enrollmentId: z.string(),
        sectionId: z.string(),
        sectionName: z.string(),
        ...stay,
      }),
    ),
    account: z
      .object({
        /** Null for an admin's account. */
        loginCode: z.string().nullable(),
        status: z.enum(['active', 'disabled']),
        awaitingFirstSignIn: z.boolean(),
        /** Notifications on a phone, for a parent in ordinary use; null for anyone else. */
        push: z.boolean().nullable(),
        roles: z.array(z.enum(ROLES)),
      })
      .nullable(),
  })
  .openapi('PersonPage');
export type PersonPage = z.infer<typeof PersonPageSchema>;
