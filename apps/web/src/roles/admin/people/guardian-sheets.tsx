// Linking a parent to a student and unlinking one (T1.3b, screens 25 and 45). Both name the two people and say
// what the change does, and the server asks for the admin's password.
import { useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { adminStrings } from '../strings.ts';
import { type AccountEnd, ConfirmSheet, joined } from './account-sheets.tsx';
import { ParentName } from './parts.tsx';
import { type ChosenParent, type PersonPage, type Relative, setGuardian } from './people-api.ts';
import { ParentPicker } from './person-picker.tsx';
import { peopleStrings } from './strings.ts';

/** Null asks which parent to link; a parent is the one to unlink. */
export type GuardianAction = { readonly unlink: Relative | null };

export default function GuardianSheet({
  api,
  student,
  action: { unlink },
  onEnd,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly student: PersonPage;
  readonly action: GuardianAction;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const [chosen, setChosen] = useState<ChosenParent | null>(null);
  const child = isolate(student.fullName);
  if (unlink !== null) {
    return (
      <ConfirmSheet
        api={api}
        title={peopleStrings.unlinkTitle(isolate(unlink.fullName), joined(student.fullName))}
        body={peopleStrings.unlinkBody(child)}
        submit={peopleStrings.unlink}
        variant="danger"
        cancelLabel={adminStrings.back}
        action={() => setGuardian(api, student.personId, unlink.personId, false)}
        onEnd={onEnd}
      />
    );
  }
  if (chosen === null) {
    return (
      <ParentPicker
        api={api}
        title={peopleStrings.linkParent}
        taken={student.guardians.map(({ personId }) => personId)}
        onChoose={setChosen}
        onClose={() => onEnd('closed')}
      />
    );
  }
  return (
    <ConfirmSheet
      api={api}
      title={peopleStrings.linkTitle}
      body={peopleStrings.linkBody(isolate(chosen.fullName), child)}
      submit={peopleStrings.linkConfirm}
      action={() => setGuardian(api, student.personId, chosen.personId, true)}
      onEnd={onEnd}
    >
      {chosen.children.length === 0 ? null : <ParentName parent={chosen} />}
    </ConfirmSheet>
  );
}
