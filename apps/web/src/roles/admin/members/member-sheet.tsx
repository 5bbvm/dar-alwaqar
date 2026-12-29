// What an admin changes about another one (T1.3c, screen 35): the choice, then a question that names the person
// and says what happens. A new slip is shown by the pages that show every slip (D-125).
import { useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { type AccountEnd, ConfirmSheet, joined } from '../people/account-sheets.tsx';
import { peopleStrings } from '../people/strings.ts';
import ResetSheet, { type ResetEnd } from '../reset-sheet.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { type Member, reissueAdmin, removeAdmin, setAdminEnabled } from './members-api.ts';
import { memberStrings } from './strings.ts';

export type MemberEnd = AccountEnd | ResetEnd;

export default function MemberSheet({
  api,
  slips,
  member,
  onEnd,
}: {
  readonly api: Pick<Api, 'request' | 'reauth' | 'peerReset'>;
  readonly slips: SlipStore;
  readonly member: Member;
  readonly onEnd: (end: MemberEnd) => void;
}) {
  const [action, setAction] = useState<
    'reset' | 'reissue' | 'disable' | 'enable' | 'remove' | null
  >(null);
  const { personId, fullName } = member;
  const name = isolate(fullName);
  switch (action) {
    case 'reset':
      return (
        <ResetSheet api={api} slips={slips} personId={personId} name={fullName} onEnd={onEnd} />
      );
    case 'reissue':
      return (
        <ConfirmSheet
          api={api}
          title={memberStrings.reissueTitle(joined(fullName))}
          body={memberStrings.reissueBody}
          submit={memberStrings.reissue}
          action={() => slips.receive(() => reissueAdmin(api, personId))}
          hold={slips.hold}
          done="slip"
          onEnd={onEnd}
        />
      );
    case 'disable':
      return (
        <ConfirmSheet
          api={api}
          title={peopleStrings.disableTitle(name)}
          body={peopleStrings.disableBody}
          submit={peopleStrings.disable}
          variant="danger"
          cancelLabel={adminStrings.back}
          action={() => setAdminEnabled(api, personId, false)}
          onEnd={onEnd}
        />
      );
    case 'enable':
      return (
        <ConfirmSheet
          api={api}
          title={peopleStrings.enableTitle(name)}
          body={peopleStrings.enableBody}
          submit={peopleStrings.enable}
          action={() => setAdminEnabled(api, personId, true)}
          onEnd={onEnd}
        />
      );
    case 'remove':
      return (
        <ConfirmSheet
          api={api}
          title={memberStrings.removeTitle(name)}
          body={memberStrings.removeBody}
          submit={memberStrings.remove}
          variant="danger"
          action={() => removeAdmin(api, personId)}
          onEnd={onEnd}
        />
      );
    default: {
      const active = member.status === 'active';
      return (
        <Sheet title={name} onClose={() => onEnd('closed')}>
          {member.reissuable ? (
            <Button block variant="secondary" onClick={() => setAction('reissue')}>
              {memberStrings.reissue}
            </Button>
          ) : null}
          {active && !member.reissuable ? (
            <Button block variant="secondary" onClick={() => setAction('reset')}>
              {adminStrings.reset}
            </Button>
          ) : null}
          <Button
            block
            variant={active ? 'dangerOutline' : 'secondary'}
            onClick={() => setAction(active ? 'disable' : 'enable')}
          >
            {active ? peopleStrings.disable : peopleStrings.enable}
          </Button>
          <Button block variant="dangerOutline" onClick={() => setAction('remove')}>
            {memberStrings.removeFromAdmins}
          </Button>
          <Button block variant="secondary" onClick={() => onEnd('closed')}>
            {strings.shell.cancel}
          </Button>
        </Sheet>
      );
    }
  }
}
