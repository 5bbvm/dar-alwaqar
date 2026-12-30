// Changing a student's section (T1.4, screens 26 and 47): enrolling, transferring and ending. Loaded when the
// first of them opens. What a try whose answer was lost has done is read from the student's file.
import { addDays } from '@dar-alwaqar/shared';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import type { Api, ApiResult } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button, type ButtonVariant } from '../../../ui/button.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { formatDay, today } from '../days.ts';
import { type AccountEnd, CurrentData, useChange } from '../people/account-sheets.tsx';
import { newPersonId, type PersonPage } from '../people/people-api.ts';
import { FlowMessage } from '../reauth-flow.tsx';
import { endStay, enroll, refusedWith, type Stay, transfer } from './enrollment-api.ts';
import {
  type ChosenSection,
  DayField,
  dayRange,
  outside,
  SectionSelect,
  useSectionsReload,
} from './section-choice.tsx';
import { enrollmentStrings } from './strings.ts';

/** Without a stay, the student is put in a section. */
export type EnrollmentAction =
  { readonly kind: 'enroll' } | { readonly kind: 'transfer' | 'end'; readonly stay: Stay };

interface Props {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly student: PersonPage;
  readonly onEnd: (end: AccountEnd) => void;
}

export default function EnrollmentSheet({
  action,
  ...props
}: Props & { readonly action: EnrollmentAction }) {
  if (action.kind === 'end') return <EndSheet {...props} stay={action.stay} />;
  return <JoinSheet {...props} stay={action.kind === 'transfer' ? action.stay : null} />;
}

const REFUSALS = {
  section_unavailable: enrollmentStrings.sectionUnavailable,
  enrollment_overlap: enrollmentStrings.overlap,
  validation_failed: enrollmentStrings.dayRefused,
};

function ChangeForm({
  title,
  submit,
  variant = 'primary',
  api,
  action,
  valid,
  onEnd,
  children,
}: {
  readonly title: string;
  readonly submit: string;
  readonly variant?: ButtonVariant;
  readonly api: Props['api'];
  readonly action: () => Promise<ApiResult<null>>;
  /** Shows what is missing and moves the focus there, or answers that nothing is. */
  readonly valid: () => boolean;
  readonly onEnd: Props['onEnd'];
  readonly children: (locked: boolean) => ReactNode;
}) {
  const { flow, stale, cancel } = useChange(api, action, () => onEnd('saved'), onEnd, REFUSALS);
  const send = (event: FormEvent): void => {
    event.preventDefault();
    if (valid()) void flow.confirm();
  };
  return (
    <Sheet title={title} onClose={cancel} busy={flow.busy}>
      <form noValidate onSubmit={send} className="flex flex-col gap-4">
        {children(flow.busy || stale)}
        <FlowMessage flow={flow} />
        {stale ? (
          <CurrentData onEnd={onEnd} />
        ) : (
          <Button
            block
            type="submit"
            variant={variant}
            busy={flow.busy}
            busyLabel={submit}
            disabled={flow.waiting}
          >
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

/** Enrolling, or transferring from `stay`: a section and the first day in it. */
function JoinSheet({ api, student, stay, onEnd }: Props & { readonly stay: Stay | null }) {
  // One ID per form, so a repeated request never writes a second enrolment.
  const [enrollmentId] = useState(newPersonId);
  const [section, setSection] = useState<ChosenSection | null>(null);
  // A new enrolment cannot begin before the last one ended.
  const range = stay === null ? dayRange(0, lastEnd(student)) : dayRange(1, stay.startsOn);
  const [startsOn, setStartsOn] = useState(range.last);
  const [checked, setChecked] = useState(false);
  const sectionRef = useRef<HTMLSelectElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const dayError = outside(startsOn, range);
  const name = isolate(student.fullName);
  const reloadSections = useSectionsReload();
  const save = async (): Promise<ApiResult<null>> => {
    // Only sent once a section was chosen.
    const body = { enrollmentId, sectionId: section?.sectionId ?? '', startsOn };
    const result =
      stay === null
        ? await enroll(api, student.personId, body)
        : await transfer(api, student.personId, stay.enrollmentId, body);
    if (refusedWith(result, 'section_unavailable')) {
      setSection(null);
      reloadSections();
    }
    return result;
  };
  return (
    <ChangeForm
      title={
        stay === null ? enrollmentStrings.enrollTitle(name) : enrollmentStrings.transferTitle(name)
      }
      submit={stay === null ? enrollmentStrings.enrollConfirm : enrollmentStrings.transfer}
      api={api}
      action={save}
      valid={() => {
        setChecked(true);
        if (section === null) sectionRef.current?.focus();
        else if (dayError !== undefined) dayRef.current?.focus();
        return section !== null && dayError === undefined;
      }}
      onEnd={onEnd}
    >
      {(locked) => (
        <>
          {stay === null ? null : (
            <p className="text-ink-muted">
              {enrollmentStrings.fromSection(isolate(stay.sectionName))}
            </p>
          )}
          <SectionSelect
            api={api}
            label={stay === null ? enrollmentStrings.section : enrollmentStrings.to}
            empty={enrollmentStrings.choose}
            except={stay?.sectionId}
            value={section}
            error={checked && section === null ? enrollmentStrings.sectionMissing : undefined}
            locked={locked}
            selectRef={sectionRef}
            onChoose={setSection}
          >
            <DayField
              label={stay === null ? enrollmentStrings.from : enrollmentStrings.startingOn}
              {...(stay === null ? { help: enrollmentStrings.fromHelp } : {})}
              value={startsOn}
              range={range}
              error={checked ? dayError : undefined}
              locked={locked}
              inputRef={dayRef}
              onChange={setStartsOn}
            />
          </SectionSelect>
        </>
      )}
    </ChangeForm>
  );
}

const lastEnd = ({ enrollments }: PersonPage): string =>
  enrollments.reduce((last, { endsOn }) => (endsOn !== null && endsOn > last ? endsOn : last), '');

function EndSheet({ api, student, stay, onEnd }: Props & { readonly stay: Stay }) {
  // The server counts from the first day after. The day before the first one closes a mistake with no days.
  const from = dayRange(1, stay.startsOn);
  const range = { first: addDays(from.first, -1), last: today() };
  const voids = range.first < stay.startsOn && range.first < range.last;
  const [last, setLast] = useState(range.last);
  const [checked, setChecked] = useState(false);
  const dayRef = useRef<HTMLInputElement>(null);
  const error = outside(last, range);
  return (
    <ChangeForm
      title={enrollmentStrings.endTitle(isolate(student.fullName), isolate(stay.sectionName))}
      submit={enrollmentStrings.endConfirm}
      variant="danger"
      api={api}
      action={() => endStay(api, student.personId, stay, addDays(last, 1))}
      valid={() => {
        setChecked(true);
        if (error !== undefined) dayRef.current?.focus();
        return error === undefined;
      }}
      onEnd={onEnd}
    >
      {(locked) => (
        <>
          <DayField
            label={enrollmentStrings.last}
            {...(voids ? { help: enrollmentStrings.endHelp(formatDay(range.first)) } : {})}
            value={last}
            range={range}
            error={checked ? error : undefined}
            locked={locked}
            inputRef={dayRef}
            onChange={setLast}
          />
          <p className="text-ink-muted">{enrollmentStrings.endBody}</p>
        </>
      )}
    </ChangeForm>
  );
}
