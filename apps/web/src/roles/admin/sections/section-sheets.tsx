// What an admin changes about a section (T1.2, screens 30, 38 and 48): its details, its times, its teachers,
// and archiving. Loaded when the first of them opens.
import { type FormEvent, useRef, useState } from 'react';
import type { Api, ApiResult } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { checkLink } from '../contact.ts';
import { enrollmentStrings } from '../enrollment/strings.ts';
import {
  type AccountEnd,
  ConfirmSheet,
  CurrentData,
  useChange,
} from '../people/account-sheets.tsx';
import { checkName } from '../people/full-name.ts';
import { ParentName } from '../people/parts.tsx';
import { type ChosenParent, newPersonId, type Relative } from '../people/people-api.ts';
import { type Gender, GenderField } from '../people/person-fields.tsx';
import { PersonChoice } from '../people/person-picker.tsx';
import { FlowMessage } from '../reauth-flow.tsx';
import { adminStrings } from '../strings.ts';
import { Clashes, ScheduleSheet } from './schedule-sheet.tsx';
import {
  archiveSection,
  assignTeacher,
  type Clash,
  createSection,
  removeTeacher,
  type SectionPage,
  updateSection,
} from './sections-api.ts';
import { sectionStrings } from './strings.ts';

export type SectionAction =
  | { readonly kind: 'edit' | 'schedule' | 'assign' | 'archive' }
  | { readonly kind: 'remove'; readonly teacher: Relative };

type SheetApi = Pick<Api, 'request' | 'reauth'>;

export default function SectionSheet({
  api,
  section,
  action,
  onEnd,
}: {
  readonly api: SheetApi;
  readonly section: SectionPage;
  readonly action: SectionAction;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const { sectionId, version } = section;
  const name = isolate(section.name);
  switch (action.kind) {
    case 'edit':
      return (
        <SectionForm
          api={api}
          title={sectionStrings.editTitle(name)}
          submit={adminStrings.save}
          read={section}
          save={(fields) => updateSection(api, sectionId, { ...fields, version })}
          onEnd={onEnd}
        />
      );
    case 'schedule':
      return <ScheduleSheet api={api} section={section} onEnd={onEnd} />;
    case 'assign':
      return <AssignSheet api={api} section={section} onEnd={onEnd} />;
    case 'remove':
      return (
        <ConfirmSheet
          api={api}
          title={sectionStrings.removeTitle(isolate(action.teacher.fullName), name)}
          body={sectionStrings.removeBody}
          submit={sectionStrings.remove}
          variant="danger"
          cancelLabel={adminStrings.back}
          action={() => removeTeacher(api, sectionId, action.teacher.personId)}
          onEnd={onEnd}
        />
      );
    default:
      return (
        <ConfirmSheet
          api={api}
          title={sectionStrings.archiveTitle(name)}
          body={sectionStrings.archiveBody}
          submit={sectionStrings.archiveConfirm}
          variant="danger"
          // Someone was put in it since the page was read; closing the question reads it again.
          refusals={{ section_in_use: enrollmentStrings.inUseNow }}
          action={() => archiveSection(api, sectionId, version)}
          onEnd={onEnd}
        />
      );
  }
}

export function NewSection({
  api,
  onEnd,
}: {
  readonly api: SheetApi;
  readonly onEnd: (end: AccountEnd, sectionId: string) => void;
}) {
  // One per form, so a repeated request never makes a second section.
  const [sectionId] = useState(newPersonId);
  return (
    <SectionForm
      api={api}
      title={sectionStrings.newTitle}
      submit={sectionStrings.create}
      read={null}
      save={(fields) => createSection(api, { ...fields, sectionId })}
      onEnd={(end) => onEnd(end, sectionId)}
    />
  );
}

type Fields = Pick<SectionPage, 'name' | 'gender' | 'groupLink'>;
/** As the API counts it, after single spaces. */
const NAME_MAX_LENGTH = 80;

function SectionForm({
  api,
  title,
  submit,
  read,
  save,
  onEnd,
}: {
  readonly api: SheetApi;
  readonly title: string;
  readonly submit: string;
  readonly read: Fields | null;
  readonly save: (fields: Fields) => Promise<ApiResult<null>>;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const [typedName, setTypedName] = useState(read?.name ?? '');
  const [gender, setGender] = useState<Gender | null>(read?.gender ?? null);
  const [typedLink, setTypedLink] = useState(read?.groupLink ?? '');
  const [checked, setChecked] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const genderRef = useRef<HTMLFieldSetElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const { fullName: name } = checkName(typedName);
  const groupLink = checkLink(typedLink);
  const nameError =
    name === ''
      ? sectionStrings.nameMissing
      : name.length > NAME_MAX_LENGTH
        ? sectionStrings.nameTooLong
        : undefined;
  const { flow, stale, cancel } = useChange(
    api,
    // Only sent once every field was checked.
    () => save({ name, gender: gender ?? 'male', groupLink: groupLink ?? null }),
    () => onEnd('saved'),
    onEnd,
    { name_taken: sectionStrings.nameTaken, validation_failed: sectionStrings.invalid },
  );
  const locked = flow.busy || stale;
  const send = (event: FormEvent): void => {
    event.preventDefault();
    setChecked(true);
    if (nameError !== undefined) nameRef.current?.focus();
    else if (gender === null) genderRef.current?.querySelector('button')?.focus();
    else if (groupLink === undefined) linkRef.current?.focus();
    else void flow.confirm();
  };
  return (
    <Sheet title={title} onClose={cancel} busy={flow.busy}>
      <form noValidate onSubmit={send} className="flex flex-col gap-4">
        <TextField
          label={sectionStrings.name}
          inputRef={nameRef}
          autoComplete="off"
          value={typedName}
          readOnly={locked}
          error={checked ? nameError : undefined}
          onChange={(event) => setTypedName(event.target.value)}
        />
        <GenderField
          value={gender}
          missing={checked && gender === null}
          fieldRef={genderRef}
          labels={sectionStrings}
          onChoose={(next) => {
            if (!locked) setGender(next);
          }}
        />
        <TextField
          label={sectionStrings.link}
          help={sectionStrings.linkHelp}
          inputRef={linkRef}
          type="url"
          dir="ltr"
          inputClassName="text-end"
          autoComplete="off"
          value={typedLink}
          readOnly={locked}
          error={checked && groupLink === undefined ? adminStrings.linkInvalid : undefined}
          onChange={(event) => setTypedLink(event.target.value)}
        />
        <FlowMessage flow={flow} />
        {stale ? (
          <CurrentData onEnd={onEnd} />
        ) : (
          <Button block type="submit" busy={flow.busy} busyLabel={submit} disabled={flow.waiting}>
            {submit}
          </Button>
        )}
      </form>
      <Button block variant="secondary" disabled={flow.busy} onClick={cancel}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}

/** Choosing a teacher, then what it opens to them; a clash with another section is asked about once more. */
function AssignSheet({
  api,
  section,
  onEnd,
}: {
  readonly api: SheetApi;
  readonly section: SectionPage;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const [chosen, setChosen] = useState<ChosenParent | null>(null);
  const [clashes, setClashes] = useState<readonly Clash[]>([]);
  const found = useRef<readonly Clash[]>([]);
  if (chosen === null) {
    return (
      <Sheet title={sectionStrings.assign} onClose={() => onEnd('closed')}>
        <PersonChoice
          api={api}
          list="teachers"
          taken={section.teachers.map(({ personId }) => personId)}
          nobodyLeft={sectionStrings.noOtherTeacher}
          ready={(account) => account.status === 'active'}
          onChoose={setChosen}
        />
        <Button block variant="secondary" onClick={() => onEnd('closed')}>
          {strings.shell.cancel}
        </Button>
      </Sheet>
    );
  }
  const clashing = clashes.length > 0;
  return (
    <ConfirmSheet
      api={api}
      title={sectionStrings.assignTitle(isolate(chosen.fullName), isolate(section.name))}
      body={sectionStrings.assignBody}
      submit={clashing ? sectionStrings.assignAnyway : sectionStrings.assignConfirm}
      refusals={{ teacher_unavailable: sectionStrings.teacherUnavailable }}
      action={async () => {
        const result = await assignTeacher(api, section.sectionId, chosen.personId, clashing);
        found.current = result.ok ? result.data.clashes : [];
        return result;
      }}
      onEnd={(end) => {
        if (end === 'saved' && found.current.length > 0) setClashes(found.current);
        else onEnd(end);
      }}
    >
      {/* A teacher may also be a parent: the children tell two people of one name apart. */}
      {chosen.children.length === 0 ? null : <ParentName parent={chosen} />}
      <Clashes clashes={clashes} />
    </ConfirmSheet>
  );
}
