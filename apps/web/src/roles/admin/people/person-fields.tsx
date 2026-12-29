// What the two forms for a new person share (T1.3a, T1.3c): the gender, and the question about people of the
// same name, so nobody gets a second file by accident.
import { type Ref, useId } from 'react';
import { isolate } from '../../../platform/i18n/format.ts';
import { Button } from '../../../ui/button.tsx';
import { adminStrings } from '../strings.ts';
import { Chip } from './parts.tsx';
import type { SamePerson } from './people-api.ts';
import { peopleStrings } from './strings.ts';

const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

/** What the field says: about a person, unless the form is about something else. */
interface GenderLabels {
  readonly gender: string;
  readonly genders: Readonly<Record<Gender, string>>;
  readonly genderMissing: string;
}

export function GenderField({
  labels = peopleStrings,
  value,
  missing,
  fieldRef,
  onChoose,
}: {
  readonly labels?: GenderLabels;
  readonly value: Gender | null;
  readonly missing: boolean;
  readonly fieldRef: Ref<HTMLFieldSetElement>;
  readonly onChoose: (gender: Gender) => void;
}) {
  const errorId = useId();
  return (
    <fieldset
      ref={fieldRef}
      aria-describedby={missing ? errorId : undefined}
      className="flex flex-col gap-1"
    >
      <legend className="mb-1 text-sm font-semibold">{labels.gender}</legend>
      <div className="flex gap-2">
        {GENDERS.map((option) => (
          <Chip key={option} on={value === option} onClick={() => onChoose(option)}>
            {labels.genders[option]}
          </Chip>
        ))}
      </div>
      {missing ? (
        <p id={errorId} className="text-sm text-danger">
          {labels.genderMissing}
        </p>
      ) : null}
    </fieldset>
  );
}

/** «ولي أمر», or «طالب» for a child; both, or several roles, when the person has them; and the children. */
function describe({ fullName, student, children, roles }: SamePerson): string {
  const child = student && !roles.includes('student') ? (['student'] as const) : [];
  const names = children.map(isolate).join('، ');
  const about = [
    ...[...child, ...roles].map((role) => adminStrings.roleNames[role]),
    ...(names === '' ? [] : [peopleStrings.childrenNamed(names)]),
  ].join('، ');
  return peopleStrings.sameName(isolate(fullName), about);
}

export function SameNameQuestion({
  same,
  questionRef,
  onOpen,
  onAnother,
}: {
  readonly same: readonly SamePerson[];
  readonly questionRef: Ref<HTMLDivElement>;
  readonly onOpen: (personId: string) => void;
  readonly onAnother: () => void;
}) {
  return (
    <div ref={questionRef} role="alert" tabIndex={-1} className="flex flex-col gap-3 outline-none">
      {same.map((one) => (
        <div
          key={one.personId}
          className="flex flex-col items-start gap-2 rounded-card border-s-4 border-line-strong bg-surface-raised px-3 py-2"
        >
          <p className="wrap-anywhere">{describe(one)}</p>
          <Button variant="secondary" onClick={() => onOpen(one.personId)}>
            {peopleStrings.openFile}
          </Button>
        </div>
      ))}
      <Button variant="secondary" onClick={onAnother}>
        {peopleStrings.anotherPerson}
      </Button>
    </div>
  );
}
