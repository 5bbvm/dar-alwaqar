// What was typed on an evaluation's page and is not saved (T2.4). Only the fields that were touched are kept, so a
// newer saved version shows through everywhere else.
import { ASSIGNMENT_MAX_LENGTH, cleanText, NOTE_MAX_LENGTH } from '@dar-alwaqar/shared';
import type { StudentEvaluation } from './evaluation-api.ts';

export const SUBJECTS = ['memorization', 'tajweed', 'behavior'] as const;
export type Subject = (typeof SUBJECTS)[number];
export interface Fields extends Readonly<Record<Subject, number | null>> {
  readonly note: string;
  readonly assignment: string;
}
export type Field = keyof Fields;
export type Draft = Partial<Fields>;
export const LIMITS = { note: NOTE_MAX_LENGTH, assignment: ASSIGNMENT_MAX_LENGTH } as const;

/** As it is stored. A text with half a character in it stays as typed, and the server refuses it. */
export const stored = (text: string): string => {
  const clean = cleanText(text, Number.POSITIVE_INFINITY);
  return clean === undefined ? text : (clean ?? '');
};
const sameValue = (one: Fields[Field], other: Fields[Field]): boolean =>
  typeof one === 'string' && typeof other === 'string'
    ? stored(one) === stored(other)
    : one === other;

export const savedFields = ({ evaluation, assignment }: StudentEvaluation): Fields => ({
  memorization: evaluation?.memorization ?? null,
  tajweed: evaluation?.tajweed ?? null,
  behavior: evaluation?.behavior ?? null,
  note: evaluation?.note ?? '',
  assignment: assignment?.text ?? '',
});

const isChange = (field: Field, draft: Draft, saved: Fields): boolean => {
  const typed = draft[field];
  return typed !== undefined && !sameValue(typed, saved[field]);
};

/** What a save would send. An assignment is replaced, never cleared, so an empty one is no change. */
export const changes = (draft: Draft, saved: Fields) => ({
  evaluation: ([...SUBJECTS, 'note'] as const).some((field) => isChange(field, draft, saved)),
  assignment: isChange('assignment', draft, saved) && stored(draft.assignment ?? '') !== '',
});

/** The draft without what is saved by now. */
export const pruned = (draft: Draft, saved: Fields): Draft =>
  Object.fromEntries(
    Object.entries(draft).filter(([field]) => isChange(field as Field, draft, saved)),
  );

/** Typed here, and changed by someone else since: what is saved now is named beside it. */
export const contested = (
  field: Field,
  draft: Draft,
  seen: Fields | null,
  saved: Fields,
): boolean =>
  seen !== null && isChange(field, draft, saved) && !sameValue(seen[field], saved[field]);
