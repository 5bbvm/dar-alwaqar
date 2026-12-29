// What an admin changes about one person (T1.3a, screens 27, 38, 39 and 46): the name, the roles, a new
// password, and whether the account may sign in. Each asks first, with what it does, and asks for the
// admin's own password when the server wants it. Loaded when the first of them opens.
import type { ProblemCode } from '@dar-alwaqar/shared';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api, ApiResult } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button, type ButtonVariant } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { FlowMessage, PasswordStep, releaseFocus, useReauthFlow } from '../reauth-flow.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { checkName } from './full-name.ts';
import {
  type ManagedRole,
  type PersonPage,
  readPerson,
  resetPassword,
  setEnabled,
  setRole,
  updatePerson,
} from './people-api.ts';
import { peopleStrings } from './strings.ts';

export type AccountAction =
  | { readonly kind: 'rename' | 'reset' | 'disable' | 'enable' }
  | { readonly kind: 'grant' | 'revoke'; readonly role: ManagedRole };

/**
 * How a sheet ended: nothing happened, the change is saved, a new slip waits, a setup code is on screen, or
 * what the page shows is no longer true.
 */
export type AccountEnd = 'closed' | 'saved' | 'slip' | 'code' | 'outdated';

export interface AccountSheetProps {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly slips: SlipStore;
  readonly person: PersonPage;
  readonly self: boolean;
  readonly action: AccountAction;
  readonly onEnd: (end: AccountEnd) => void;
}

/** An isolate cuts the joined «لـ» from a name, so a name in Arabic letters goes without one. */
export const joined = (name: string): string =>
  /^\p{Script=Arabic}[\p{Script=Arabic}\p{M}\p{Nd}\p{Zs}]*$/u.test(name)
    ? name
    : `ـ${isolate(name)}`;

export default function AccountSheet(props: AccountSheetProps) {
  const { api, slips, person, action, onEnd } = props;
  const { personId } = person;
  const name = isolate(person.fullName);
  switch (action.kind) {
    case 'rename':
      return <RenameSheet {...props} />;
    case 'reset':
      return (
        <ConfirmSheet
          api={api}
          title={peopleStrings.resetTitle(joined(person.fullName))}
          body={peopleStrings.resetBody}
          submit={peopleStrings.resetConfirm}
          action={() =>
            slips.receive(
              () => resetPassword(api, personId),
              person.account?.roles.includes('parent') === true,
            )
          }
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
          action={() => setEnabled(api, personId, false)}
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
          action={() => setEnabled(api, personId, true)}
          onEnd={onEnd}
        />
      );
    default: {
      const { role } = action;
      const grant = action.kind === 'grant';
      const title = grant ? peopleStrings.grantTitle : peopleStrings.revokeTitle;
      return (
        <ConfirmSheet
          api={api}
          title={title(adminStrings.roleNames[role], name)}
          body={props.self ? peopleStrings.ownAccount : undefined}
          submit={grant ? peopleStrings.grant : peopleStrings.revoke}
          refusals={{
            role_in_use: role === 'teacher' ? peopleStrings.teachingRole : peopleStrings.linkedRole,
          }}
          action={() => setRole(api, personId, role, grant)}
          onEnd={onEnd}
        />
      );
    }
  }
}

/** What a refusal means here; the server's other refusals have their general message. */
type Refusals = Readonly<Partial<Record<ProblemCode, string>>>;

type Hold<T> = (work: () => Promise<ApiResult<T>>) => Promise<ApiResult<T>>;

/** The flow every change shares: what another admin changed meanwhile, or a refusal, is said in the sheet. */
export function useChange<T>(
  api: Pick<Api, 'reauth'>,
  action: () => Promise<ApiResult<T>>,
  onDone: (data: T) => void,
  onEnd: (end: AccountEnd) => void,
  refusals: Refusals = {},
  hold?: Hold<T>,
) {
  const [stale, setStale] = useState(false);
  const flow = useReauthFlow({
    api,
    action,
    hold,
    onDone,
    // Gone, or an admin's by now: the page reads again and says so.
    onEnd: () => onEnd('outdated'),
    refused: (code) => {
      if (refusals[code] !== undefined) return refusals[code];
      if (code === 'last_role') return peopleStrings.lastRole;
      if (code === 'guardian_unavailable') return peopleStrings.parentUnavailable;
      if (code === 'validation_failed') return peopleStrings.nameInvalid;
      if (code !== 'stale_version') return undefined;
      releaseFocus();
      setStale(true);
      return adminStrings.stale;
    },
  });
  const cancel = (): void => onEnd(flow.failed() ? 'outdated' : 'closed');
  return { flow, stale, cancel };
}

export function ConfirmSheet<T>({
  api,
  title,
  body,
  children,
  submit,
  variant = 'primary',
  cancelLabel = strings.shell.cancel,
  action,
  hold,
  done = 'saved',
  refusals,
  onEnd,
}: {
  readonly api: Pick<Api, 'reauth'>;
  readonly title: string;
  readonly body?: string | undefined;
  /** Shown under the text, and still there while the password is typed. */
  readonly children?: ReactNode;
  readonly submit: string;
  readonly variant?: ButtonVariant;
  readonly cancelLabel?: string;
  readonly action: () => Promise<ApiResult<T>>;
  readonly hold?: Hold<T>;
  readonly done?: AccountEnd;
  readonly refusals?: Refusals;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const { flow, stale, cancel } = useChange(api, action, () => onEnd(done), onEnd, refusals, hold);
  return (
    <Sheet title={title} onClose={cancel} busy={flow.busy}>
      {body === undefined ? null : <p>{body}</p>}
      {children}
      {flow.step === 'reauth' ? (
        <PasswordStep
          flow={flow}
          help={adminStrings.ownPassword}
          submit={submit}
          variant={variant}
        />
      ) : (
        <>
          <FlowMessage flow={flow} />
          {stale ? (
            <CurrentData onEnd={onEnd} />
          ) : (
            <Button
              block
              variant={variant}
              busy={flow.busy}
              busyLabel={submit}
              disabled={flow.waiting}
              onClick={() => void flow.confirm()}
            >
              {submit}
            </Button>
          )}
        </>
      )}
      <Button block variant="secondary" disabled={flow.busy} onClick={cancel}>
        {cancelLabel}
      </Button>
    </Sheet>
  );
}

/** Takes the place of the save button after a conflict, and the focus that button had. */
export function CurrentData({ onEnd }: { readonly onEnd: (end: AccountEnd) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector('button')?.focus(), []);
  return (
    <div ref={ref}>
      <Button block onClick={() => onEnd('outdated')}>
        {adminStrings.showCurrent}
      </Button>
    </div>
  );
}

function RenameSheet({ api, person, onEnd }: AccountSheetProps) {
  const { personId, gender, version } = person;
  const [name, setName] = useState(person.fullName);
  const [nameError, setNameError] = useState<string | undefined>();
  const nameRef = useRef<HTMLInputElement>(null);
  const { fullName, problem } = checkName(name);
  const save = async (): Promise<ApiResult<unknown>> => {
    const result = await updatePerson(api, personId, { fullName, gender, version });
    if (result.ok || result.failure.kind !== 'problem' || result.failure.code !== 'stale_version') {
      return result;
    }
    // An earlier try may have been saved although its answer was lost: then this is no conflict.
    const now = await readPerson(api, personId);
    if (!now.ok) return now;
    return now.data.fullName === fullName && now.data.gender === gender ? now : result;
  };
  const { flow, stale, cancel } = useChange(api, save, () => onEnd('saved'), onEnd);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setNameError(problem);
    if (problem !== undefined) nameRef.current?.focus();
    else if (fullName === person.fullName) cancel();
    else void flow.confirm();
  };
  return (
    <Sheet title={peopleStrings.rename} onClose={cancel} busy={flow.busy}>
      {flow.step === 'reauth' ? (
        <PasswordStep flow={flow} help={adminStrings.ownPassword} submit={adminStrings.save} />
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <TextField
            label={peopleStrings.fullName}
            inputRef={nameRef}
            autoComplete="off"
            enterKeyHint="done"
            value={name}
            readOnly={flow.busy || stale}
            error={nameError}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(undefined);
            }}
          />
          <FlowMessage flow={flow} />
          {stale ? (
            <CurrentData onEnd={onEnd} />
          ) : (
            <Button
              block
              type="submit"
              busy={flow.busy}
              busyLabel={adminStrings.save}
              disabled={flow.waiting}
            >
              {adminStrings.save}
            </Button>
          )}
        </form>
      )}
      <Button block variant="secondary" disabled={flow.busy} onClick={cancel}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}
