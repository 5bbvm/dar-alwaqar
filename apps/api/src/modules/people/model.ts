// The people module's schemas (D-069, D-070): a person's name and gender live here and nowhere else.
import { z } from 'zod';

export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export const PERSON_STATUSES = ['active', 'anonymised', 'deleted'] as const;
export type PersonStatus = (typeof PERSON_STATUSES)[number];

/**
 * How a person is erased (D-070). `anonymise` keeps the subject history linked with its free text
 * cleared; `hard_delete` also removes the rows where the person is the data subject.
 */
export const ERASURE_MODES = ['anonymise', 'hard_delete'] as const;
export type ErasureMode = (typeof ERASURE_MODES)[number];

export const FULL_NAME_MAX_LENGTH = 200;

/**
 * A name as it is searched: the same folding as the computed column `people.search_key` (migration
 * 0010, compared letter by letter in search-key.test.ts), for the text an admin types.
 */
export const foldForSearch = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replaceAll('\u0649', '\u064A')
    .replaceAll('\u0629', '\u0647')
    .replace(/[\u0640\u064B-\u0655\u0670]/g, '')
    // SQLite's lower() knows the ASCII letters only.
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** What an admin typed, or pasted with invisible marks, as it is looked for in `people.search_key`. */
export const toSearchKey = (text: string): string =>
  foldForSearch(
    text
      // First, so a tab or a line break between two words stays a space.
      .replace(/\s+/gu, ' ')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .replace(/ +/g, ' ')
      .trim(),
  );

/**
 * A name in one form: NFC, single spaces, none at the ends. Refused with a character that is invisible
 * or changes the direction of text, so a name cannot hide or disguise itself.
 */
export const FullNameSchema = z
  .string()
  .max(FULL_NAME_MAX_LENGTH)
  .refine((name) => name.isWellFormed() && !/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(name))
  .transform((name) =>
    name
      .normalize('NFC')
      .replace(/\p{Zs}+/gu, ' ')
      .trim(),
  )
  .refine((name) => name.length >= 1 && name.length <= FULL_NAME_MAX_LENGTH);

/** Name and gender are required for every person (DOMAIN). */
export const NewPersonSchema = z.object({
  fullName: FullNameSchema,
  gender: z.enum(GENDERS),
});
export type NewPerson = z.infer<typeof NewPersonSchema>;

/** The display summary other modules may read. The name and gender are null once erased. */
export const PersonSummarySchema = z.object({
  id: z.string(),
  fullName: z.string().nullable(),
  gender: z.enum(GENDERS).nullable(),
  status: z.enum(PERSON_STATUSES),
});
export type PersonSummary = z.infer<typeof PersonSummarySchema>;

/** What an admin edits (T1.3a), with the version the edit is made from (D-120). */
export const EditablePersonSchema = z.object({
  fullName: z.string(),
  gender: z.enum(GENDERS),
  version: z.number().int().min(1),
});
export type EditablePerson = z.infer<typeof EditablePersonSchema>;

/** One page of a list, with the number of people in the whole list (T1.3a). */
export const PAGE_SIZE = 50;
export interface PeoplePage {
  readonly total: number;
  readonly people: readonly PersonName[];
}
export const PageRowSchema = z.object({
  total: z.number(),
  id: z.string().nullable(),
  fullName: z.string().nullable(),
});

/** An active person's name, for the modules that list people (T0.7b). */
export const PersonNameSchema = z.object({ id: z.string(), fullName: z.string() });
export type PersonName = z.infer<typeof PersonNameSchema>;

/** For a sentence about the person: Arabic words agree with the gender (T3.1). */
export const NameAndGenderSchema = PersonNameSchema.extend({ gender: z.enum(GENDERS) });
export type NameAndGender = z.infer<typeof NameAndGenderSchema>;

/** An erased person, as the erasure ledger records them (D-107): no personal data is left. */
export const TombstoneSchema = z.object({
  personId: z.string(),
  erasedAs: z.enum(['anonymised', 'deleted']),
  erasedAt: z.number(),
});
export type Tombstone = z.infer<typeof TombstoneSchema>;

export const PersonStatusRowSchema = z.object({
  id: z.string(),
  status: z.enum(PERSON_STATUSES),
});
