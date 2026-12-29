// A typed full name, checked before it is sent (T1.3a): one rule for adding a person and correcting a name.
import { peopleStrings } from './strings.ts';

/** As the people module counts it (FULL_NAME_MAX_LENGTH), after single spaces. */
const NAME_MAX_LENGTH = 200;

/** The name as it will be stored, and what is wrong with it, if anything. */
export function checkName(typed: string): {
  readonly fullName: string;
  readonly problem: string | undefined;
} {
  const fullName = typed
    .normalize('NFC')
    .replace(/\p{Zs}+/gu, ' ')
    .trim();
  if (fullName === '') return { fullName, problem: peopleStrings.nameMissing };
  const problem = fullName.length > NAME_MAX_LENGTH ? peopleStrings.nameTooLong : undefined;
  return { fullName, problem };
}
