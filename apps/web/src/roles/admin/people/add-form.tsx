// The form for a new student, parent or teacher (T1.3a, screens 20 and 22). Before creating, it asks whether
// someone with the same name is the same person, so nobody gets a second file by accident.
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { sleep, withSilentRetry } from '../../../features/auth/request-flow.ts';
import type { ShellMessage } from '../../../features/shell/types.ts';
import type { Api, ApiFailure } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { useRouter } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { MessageAlert } from '../notices.tsx';
import { PageTitle } from '../page-title.tsx';
import { failureMessage } from '../queries.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { checkName } from './full-name.ts';
import { ParentPicker } from './parent-picker.tsx';
import { Chip, ParentName } from './parts.tsx';
import {
  createAccount,
  createStudent,
  type NewPerson,
  type NewPersonKind,
  type SamePerson,
  samePeople,
} from './people-api.ts';
import { peopleStrings } from './strings.ts';

const GENDERS = ['male', 'female'] as const;

/** As many as the server takes at once. */
const MAX_GUARDIANS = 4;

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

export function AddForm({
  api,
  slips,
  person: { kind, personId, guardians: known },
  onSaved,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly slips: SlipStore;
  readonly person: NewPerson;
  readonly onSaved: (kind: NewPersonKind) => void;
}) {
  const history = useRouter();
  const genderId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const genderRef = useRef<HTMLFieldSetElement>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();
  const [gender, setGender] = useState<(typeof GENDERS)[number] | null>(null);
  const [genderMissing, setGenderMissing] = useState(false);
  const [guardians, setGuardians] = useState(known);
  const [picking, setPicking] = useState(false);
  /** The question that names the child and every parent before they are linked (screen 44). */
  const [confirming, setConfirming] = useState(false);
  const guardiansRef = useRef<HTMLElement>(null);
  const [same, setSame] = useState<readonly SamePerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  /** An earlier try did arrive, although its answer did not. */
  const [exists, setExists] = useState(false);
  const askedRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLDivElement>(null);
  // A question takes the place of the pressed button, and the button that of an answered question. The focus
  // goes along, but only when it was lost: someone still typing in the name keeps it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what is shown changes
  useEffect(() => {
    const { activeElement, body } = document;
    if (activeElement !== null && activeElement !== body) return;
    (askedRef.current ?? saveRef.current?.querySelector('button'))?.focus();
  }, [same, exists]);

  // With the last parent allowed, the button that opened the choice is gone, and the focus with it.
  const full = guardians.length === MAX_GUARDIANS;
  useEffect(() => {
    if (full && !picking) guardiansRef.current?.querySelector('h2')?.focus();
  }, [full, picking]);

  const refuse = (failure: ApiFailure): void => {
    if (failure.kind === 'problem' && failure.code === 'already_exists') setExists(true);
    else if (failure.kind === 'problem' && failure.code === 'guardian_unavailable') {
      setMessage({ text: peopleStrings.parentsUnavailable });
    } else if (failure.kind === 'problem' && failure.code === 'validation_failed') {
      setNameError(peopleStrings.nameInvalid);
      nameRef.current?.focus();
    } else setMessage(failureMessage(failure));
  };

  const save = async (anotherPerson: boolean, confirmed = false): Promise<void> => {
    const { fullName, problem } = checkName(name);
    setNameError(problem);
    setGenderMissing(gender === null);
    setMessage(null);
    setSame([]);
    if (problem !== undefined) return nameRef.current?.focus();
    if (gender === null) return genderRef.current?.querySelector('button')?.focus();
    setBusy(true);
    try {
      // Held from the first question on, so nobody is created after the admin left.
      const saved = await slips.hold(() =>
        send({ personId, fullName, gender }, anotherPerson, confirmed),
      );
      if (saved) onSaved(kind);
    } finally {
      if (confirmed) setConfirming(false);
      setBusy(false);
    }
  };

  /** Whether the person was created; what stopped it is on screen otherwise. */
  const send = async (
    body: { personId: string; fullName: string; gender: (typeof GENDERS)[number] },
    anotherPerson: boolean,
    confirmed: boolean,
  ): Promise<boolean> => {
    if (!anotherPerson) {
      const found = await samePeople(api, body.fullName);
      if (!found.ok) {
        refuse(found.failure);
        return false;
      }
      // An earlier try of this very form is answered by the server, not asked about here.
      const others = found.data.people.filter((one) => one.personId !== personId);
      if (others.length > 0) {
        setSame(others);
        return false;
      }
    }
    if (guardians.length > 0 && !confirmed) {
      setConfirming(true);
      return false;
    }
    const guardianIds = guardians.map((parent) => parent.personId);
    const result =
      kind === 'student'
        ? await createStudent(api, { ...body, guardianIds })
        : await slips.receive(
            () => withSilentRetry(() => createAccount(api, { ...body, roles: [kind] }), sleep),
            kind === 'parent',
          );
    if (!result.ok) refuse(result.failure);
    return result.ok;
  };

  const open = (id: string) => () => history.push(`/people/${id}`);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!busy) void save(false);
  };

  return (
    <>
      <PageTitle>{peopleStrings.formTitle[kind]}</PageTitle>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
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
        <fieldset
          ref={genderRef}
          aria-describedby={genderMissing ? genderId : undefined}
          className="flex flex-col gap-1"
        >
          <legend className="mb-1 text-sm font-semibold">{peopleStrings.gender}</legend>
          <div className="flex gap-2">
            {GENDERS.map((option) => (
              <Chip
                key={option}
                on={gender === option}
                onClick={() => {
                  if (busy) return;
                  setGender(option);
                  setGenderMissing(false);
                }}
              >
                {peopleStrings.genders[option]}
              </Chip>
            ))}
          </div>
          {genderMissing ? (
            <p id={genderId} className="text-sm text-danger">
              {peopleStrings.genderMissing}
            </p>
          ) : null}
        </fieldset>
        {kind !== 'student' ? null : (
          <section
            ref={guardiansRef}
            aria-labelledby={`${genderId}-parents`}
            className="flex flex-col gap-2"
          >
            <h2
              id={`${genderId}-parents`}
              tabIndex={-1}
              className="text-lg font-semibold outline-none"
            >
              {peopleStrings.guardian}
            </h2>
            {guardians.length === 0 ? null : (
              <ul className="flex flex-col gap-2">
                {guardians.map((parent) => (
                  <li
                    key={parent.personId}
                    className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-1"
                  >
                    <ParentName parent={parent} />
                    <Button
                      variant="quiet"
                      className="shrink-0"
                      disabled={busy}
                      aria-label={peopleStrings.removeNamed(isolate(parent.fullName))}
                      onClick={() => {
                        guardiansRef.current?.querySelector('h2')?.focus();
                        setGuardians(guardians.filter((one) => one !== parent));
                      }}
                    >
                      {peopleStrings.remove}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {full ? null : (
              <Button block variant="secondary" disabled={busy} onClick={() => setPicking(true)}>
                {guardians.length === 0 ? peopleStrings.linkParent : peopleStrings.anotherParent}
              </Button>
            )}
          </section>
        )}
        {same.length === 0 ? null : (
          <div
            ref={askedRef}
            role="alert"
            tabIndex={-1}
            className="flex flex-col gap-3 outline-none"
          >
            {same.map((one) => (
              <div
                key={one.personId}
                className="flex flex-col items-start gap-2 rounded-card border-s-4 border-line-strong bg-surface-raised px-3 py-2"
              >
                <p className="wrap-anywhere">{describe(one)}</p>
                <Button variant="secondary" onClick={open(one.personId)}>
                  {peopleStrings.openFile}
                </Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => void save(true)}>
              {peopleStrings.anotherPerson}
            </Button>
          </div>
        )}
        {exists ? (
          <div
            ref={askedRef}
            tabIndex={-1}
            className="flex flex-col items-start gap-2 outline-none"
          >
            <InlineAlert tone="error">
              {kind !== 'student'
                ? peopleStrings.accountExists
                : guardians.length === 0
                  ? peopleStrings.studentExists
                  : peopleStrings.studentExistsParents}
            </InlineAlert>
            <Button variant="secondary" onClick={open(personId)}>
              {peopleStrings.openFile}
            </Button>
          </div>
        ) : null}
        {message === null ? null : <MessageAlert message={message} />}
        {kind === 'student' ? null : (
          <p className="text-sm text-ink-muted">{peopleStrings.noNumbers}</p>
        )}
        {exists || same.length > 0 ? null : (
          <div ref={saveRef}>
            <Button block type="submit" busy={busy} busyLabel={strings.shell.loading}>
              {kind === 'student' ? peopleStrings.saveStudent : peopleStrings.createAccount}
            </Button>
          </div>
        )}
      </form>
      {picking ? (
        <ParentPicker
          api={api}
          title={guardians.length === 0 ? peopleStrings.linkParent : peopleStrings.anotherParent}
          taken={guardians.map((parent) => parent.personId)}
          onChoose={(parent) => {
            setGuardians([...guardians, parent]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
      {confirming ? (
        <Sheet
          title={peopleStrings.saveTitle(isolate(checkName(name).fullName))}
          onClose={() => setConfirming(false)}
          busy={busy}
        >
          <p>
            {peopleStrings.saveBody(
              guardians.map((parent) => isolate(parent.fullName)).join(peopleStrings.and),
              isolate(checkName(name).fullName),
            )}
          </p>
          {/* Without children on any of them, this would only repeat the names above. */}
          {guardians.every(({ children }) => children.length === 0) ? null : (
            <ul className="flex flex-col gap-2">
              {guardians.map((parent) => (
                <li key={parent.personId}>
                  <ParentName parent={parent} />
                </li>
              ))}
            </ul>
          )}
          <Button
            block
            busy={busy}
            busyLabel={adminStrings.save}
            onClick={() => void save(true, true)}
          >
            {adminStrings.save}
          </Button>
          <Button block variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
            {adminStrings.back}
          </Button>
        </Sheet>
      ) : null}
    </>
  );
}
