// One set of rules for every string catalogue (D-117): the shared one and each lazy part's own.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluationStrings } from '../features/attendance/evaluation/strings.ts';
import { attendanceStrings } from '../features/attendance/strings.ts';
import { strings } from '../platform/i18n/strings.ts';
import { pastStrings } from '../roles/admin/attendance/strings.ts';
import { calendarStrings } from '../roles/admin/calendar/strings.ts';
import { enrollmentStrings } from '../roles/admin/enrollment/strings.ts';
import { homeStrings } from '../roles/admin/home/strings.ts';
import { memberStrings } from '../roles/admin/members/strings.ts';
import { peopleStrings } from '../roles/admin/people/strings.ts';
import { sectionStrings } from '../roles/admin/sections/strings.ts';
import { mfaStrings } from '../roles/admin/sign-in/strings.ts';
import { adminStrings } from '../roles/admin/strings.ts';
import { familyStrings, inboxStrings, pushCardStrings } from '../roles/parent/strings.ts';
import { sessionStrings } from '../roles/teacher/strings.ts';
import { pushStrings } from '../sw/strings.ts';

const CATALOGUES: readonly (readonly [string, object])[] = [
  ['features/attendance/strings.ts', attendanceStrings],
  ['features/attendance/evaluation/strings.ts', evaluationStrings],
  ['platform/i18n/strings.ts', strings],
  ['roles/admin/attendance/strings.ts', pastStrings],
  ['roles/admin/calendar/strings.ts', calendarStrings],
  ['roles/admin/enrollment/strings.ts', enrollmentStrings],
  ['roles/admin/home/strings.ts', homeStrings],
  ['roles/admin/members/strings.ts', memberStrings],
  ['roles/admin/people/strings.ts', peopleStrings],
  ['roles/admin/sections/strings.ts', sectionStrings],
  ['roles/admin/sign-in/strings.ts', mfaStrings],
  ['roles/admin/strings.ts', adminStrings],
  ['roles/parent/strings.ts', { inboxStrings, familyStrings, pushCardStrings }],
  ['roles/teacher/strings.ts', sessionStrings],
  ['sw/strings.ts', pushStrings],
];

/** Every text of a catalogue; a function is called with a number for each parameter. */
const leaves = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [String(value(...Array(value.length).fill(7)))];
  return Object.values(value as object).flatMap(leaves);
};

// Browsers, authenticator apps and «QR», named as their users see them, and the start of a link to type.
const PRODUCT_NAMES =
  /\b(Safari|Chrome|Edge|Google Authenticator|Microsoft Authenticator|QR|https(?=:\/\/))\b/g;

it('covers every catalogue in the source', () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('/strings.ts'));
  expect(files.sort()).toEqual(CATALOGUES.map(([file]) => file).sort());
});

describe.each(CATALOGUES)('the catalogue %s', (_file, catalogue) => {
  it('holds Western digits only, and no Latin text but product names (design V10, T0.7b 4.3)', () => {
    const texts = leaves(catalogue);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text).toMatch(/[\u0600-\u06ff]/);
      expect(text).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
      expect(text.replace(PRODUCT_NAMES, '')).not.toMatch(/[A-Za-z]/);
    }
  });
});

it('gives parents the same words for a grade as the teacher sees', () => {
  const { subjects, grades } = familyStrings;
  expect({ subjects, grades }).toEqual({
    subjects: evaluationStrings.subjects,
    grades: evaluationStrings.grades,
  });
});
