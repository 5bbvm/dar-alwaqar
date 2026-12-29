// Adding an admin (T1.3c, screens 33 and 34): a new person, or an account that is already in use. Whoever is
// added sees and changes everything, so the sheet says so, and the server asks for the admin's password.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { ShellMessage } from '../../../features/shell/types.ts';
import type { Api, Schemas } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { MessageAlert } from '../notices.tsx';
import { type AccountEnd, ConfirmSheet } from '../people/account-sheets.tsx';
import { checkName } from '../people/full-name.ts';
import { Chip, LoadFailure } from '../people/parts.tsx';
import {
  type ChosenParent,
  newPersonId,
  type SamePerson,
  samePeople,
} from '../people/people-api.ts';
import { type Gender, GenderField, SameNameQuestion } from '../people/person-fields.tsx';
import { PersonChoice } from '../people/person-picker.tsx';
import { peopleStrings } from '../people/strings.ts';
import { failureMessage } from '../queries.tsx';
import { FlowMessage, PasswordStep, releaseFocus, useReauthFlow } from '../reauth-flow.tsx';
import { ResultSheet } from '../reset-sheet.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { addAdmin, promoteAdmin, useMembers } from './members-api.ts';
import { memberStrings } from './strings.ts';

const WAYS = ['new', 'existing'] as const;
type Way = (typeof WAYS)[number];

interface AddProps {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly slips: SlipStore;
  readonly onEnd: (end: AccountEnd) => void;
  readonly onOpenFile: (personId: string) => void;
}

export default function AddMemberSheet(props: AddProps) {
  const { api, onEnd } = props;
  const [way, setWay] = useState<Way>('new');
  const [chosen, setChosen] = useState<ChosenParent | null>(null);
  if (chosen !== null) return <Promote api={api} person={chosen} onEnd={onEnd} />;
  const ways = (
    <div className="flex flex-wrap gap-2">
      {WAYS.map((option) => (
        <Chip key={option} on={way === option} onClick={() => setWay(option)}>
          {memberStrings.ways[option]}
        </Chip>
      ))}
    </div>
  );
  if (way === 'new') return <NewAdmin {...props} ways={ways} />;
  return (
    <Sheet title={memberStrings.addTitle} onClose={() => onEnd('closed')}>
      {ways}
      <Existing api={api} onChoose={setChosen} />
      <Button block variant="secondary" onClick={() => onEnd('closed')}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}

function NewAdmin({
  api,
  slips,
  ways,
  onEnd,
  onOpenFile,
}: AddProps & { readonly ways: ReactNode }) {
  // Once per sheet, so a repeated request never makes a second person.
  const [personId] = useState(newPersonId);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();
  const [gender, setGender] = useState<Gender | null>(null);
  const [genderMissing, setGenderMissing] = useState(false);
  const [same, setSame] = useState<readonly SamePerson[]>([]);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  /** An earlier try did arrive, although its answer did not: the list shows them now. */
  const arrived = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const genderRef = useRef<HTMLFieldSetElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (same.length > 0) questionRef.current?.focus();
  }, [same]);
  const flow = useReauthFlow({
    api,
    action: () => {
      const { fullName } = checkName(name);
      if (gender === null) throw new Error('The form was sent without a gender.');
      return slips.receive(() => addAdmin(api, { personId, fullName, gender }));
    },
    hold: slips.hold,
    onDone: () => onEnd('slip'),
    onEnd: () => onEnd('outdated'),
    refused: (code) => {
      if (code === 'validation_failed') return peopleStrings.nameInvalid;
      if (code !== 'already_exists') return undefined;
      arrived.current = true;
      return memberStrings.exists;
    },
  });
  const busy = checking || flow.busy;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const { fullName, problem } = checkName(name);
    setNameError(problem);
    setGenderMissing(gender === null);
    setMessage(null);
    if (problem !== undefined) return nameRef.current?.focus();
    if (gender === null) return genderRef.current?.querySelector('button')?.focus();
    setChecking(true);
    const found = await samePeople(api, fullName);
    setChecking(false);
    if (!found.ok) return setMessage(failureMessage(found.failure));
    const others = found.data.people.filter((one) => one.personId !== personId);
    if (others.length === 0) return flow.confirm();
    // The question takes the button's place.
    releaseFocus();
    setSame(others);
  };
  const close = (): void => onEnd(arrived.current ? 'outdated' : 'closed');

  return (
    <Sheet title={memberStrings.addTitle} onClose={close} busy={busy}>
      {flow.step === 'reauth' ? (
        <>
          <p>
            <bdi className="font-semibold wrap-anywhere">{checkName(name).fullName}</bdi>
          </p>
          <InlineAlert tone="info">{memberStrings.warning}</InlineAlert>
          <PasswordStep flow={flow} help={adminStrings.ownPassword} submit={memberStrings.add} />
        </>
      ) : (
        <>
          {ways}
          <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
            <TextField
              label={peopleStrings.fullName}
              inputRef={nameRef}
              autoComplete="off"
              enterKeyHint="done"
              value={name}
              readOnly={busy}
              error={nameError}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(undefined);
                // The question was about the name as it was.
                setSame([]);
              }}
            />
            <GenderField
              value={gender}
              missing={genderMissing}
              fieldRef={genderRef}
              onChoose={(option) => {
                if (busy) return;
                setGender(option);
                setGenderMissing(false);
              }}
            />
            <InlineAlert tone="info">{memberStrings.warning}</InlineAlert>
            {message === null ? null : <MessageAlert message={message} />}
            <FlowMessage flow={flow} />
            {same.length > 0 ? (
              <SameNameQuestion
                same={same}
                questionRef={questionRef}
                onOpen={onOpenFile}
                onAnother={() => {
                  releaseFocus();
                  setSame([]);
                  void flow.confirm();
                }}
              />
            ) : (
              <Button
                block
                type="submit"
                busy={busy}
                busyLabel={memberStrings.add}
                disabled={flow.waiting}
              >
                {memberStrings.add}
              </Button>
            )}
          </form>
        </>
      )}
      <Button block variant="secondary" disabled={busy} onClick={close}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}

const LISTS = ['teachers', 'parents'] as const;

function Existing({
  api,
  onChoose,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly onChoose: (person: ChosenParent) => void;
}) {
  const { state, reload } = useMembers(api);
  const [list, setList] = useState<(typeof LISTS)[number]>('teachers');
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return <LoadFailure message={state.message} onRetry={() => void reload()} />;
  }
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {LISTS.map((option) => (
          <Chip key={option} on={list === option} onClick={() => setList(option)}>
            {peopleStrings.kinds[option]}
          </Chip>
        ))}
      </div>
      <PersonChoice
        key={list}
        api={api}
        list={list}
        taken={state.data.admins.map(({ personId }) => personId)}
        nobodyLeft={peopleStrings.noMatch}
        // Whoever printed the slip could still sign in as someone who never chose a password (D-127).
        ready={(account) => account.status === 'active' && !account.awaitingFirstSignIn}
        onChoose={onChoose}
      />
    </>
  );
}

function Promote({
  api,
  person,
  onEnd,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly person: ChosenParent;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const [code, setCode] = useState<Schemas['AdminSetupCode'] | null>(null);
  if (code !== null) {
    return (
      <ResultSheet
        result={{ enrolmentCode: code.enrolmentCode, expiresAt: code.enrolmentCodeExpiresAt }}
        onDone={() => onEnd('saved')}
      />
    );
  }
  return (
    <ConfirmSheet
      api={api}
      title={memberStrings.promoteTitle(isolate(person.fullName))}
      body={`${memberStrings.warning} ${memberStrings.sessionsEnd}`}
      submit={memberStrings.add}
      action={async () => {
        const result = await promoteAdmin(api, person.personId);
        if (result.ok) setCode(result.data);
        return result;
      }}
      // The code takes the question's place; the sheet ends once it was read.
      onEnd={(end) => {
        if (end !== 'saved') onEnd(end);
      }}
    />
  );
}
