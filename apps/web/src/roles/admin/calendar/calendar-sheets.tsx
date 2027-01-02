// What an admin changes in the calendar (T2.1, screens 31, 40 and 54): closures, and a section's extra and
// cancelled sessions. Loaded when the first of them opens.
import { addDays, isCalendarDate } from '@dar-alwaqar/shared';
import { useRef, useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { formatDay, weekdayAndDay } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { ChangeForm } from '../change-form.tsx';
import { DayField, dayRange, outside } from '../enrollment/section-choice.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { type AccountEnd, ConfirmSheet, useChange } from '../people/account-sheets.tsx';
import { checkName } from '../people/full-name.ts';
import { newPersonId } from '../people/people-api.ts';
import { sectionStrings } from '../sections/strings.ts';
import { parseEnd, parseMinute } from '../sections/times.ts';
import { adminStrings } from '../strings.ts';
import {
  addClosure,
  addSession,
  type Closure,
  cancelSession,
  type PlannedSession,
  removeClosure,
  restoreSession,
} from './calendar-api.ts';
import { sessionName } from './session-words.ts';
import { calendarStrings } from './strings.ts';

export type CalendarAction =
  | { readonly kind: 'close' }
  | { readonly kind: 'reopen'; readonly closure: Closure }
  | {
      readonly kind: 'extra';
      readonly section: { readonly sectionId: string; readonly name: string };
    }
  | {
      /** `notHeld`: one that is over, or has begun. */
      readonly kind: 'cancel' | 'notHeld' | 'restore';
      readonly sectionId: string;
      readonly session: Pick<PlannedSession, 'heldOn' | 'startsMinute'>;
    };

interface Props {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly onEnd: (end: AccountEnd) => void;
}

/** As the server's limits: a year ahead, 120 days with the first one, and 60 characters. */
const DAYS_AHEAD = 366;
const CLOSURE_DAYS = 120;
const LABEL_LENGTH = 60;

export default function CalendarSheet({
  action,
  ...props
}: Props & { readonly action: CalendarAction }) {
  const { api, onEnd } = props;
  switch (action.kind) {
    case 'close':
      return <ClosureSheet {...props} />;
    case 'extra':
      return <ExtraSheet {...props} section={action.section} />;
    case 'reopen':
      return (
        <ConfirmSheet
          api={api}
          title={calendarStrings.removeTitle(isolate(action.closure.label))}
          body={calendarStrings.removeBody}
          submit={calendarStrings.remove}
          variant="danger"
          action={() => removeClosure(api, action.closure.closureId)}
          onEnd={onEnd}
        />
      );
    default: {
      const { sectionId, session, kind } = action;
      const { heldOn, startsMinute } = session;
      const key = { sectionId, heldOn, startsMinute };
      const cancelling = kind !== 'restore';
      const words = {
        cancel: [calendarStrings.cancelTitle, calendarStrings.cancel],
        notHeld: [calendarStrings.notHeldTitle, calendarStrings.notHeldConfirm],
        restore: [calendarStrings.undoTitle, calendarStrings.undo],
      } as const;
      const [title, submit] = words[kind];
      return (
        <ConfirmSheet
          api={api}
          title={title}
          submit={submit}
          variant={cancelling ? 'danger' : 'primary'}
          cancelLabel={adminStrings.back}
          refusals={{
            session_submitted: calendarStrings.hasAttendance,
            session_not_restorable: calendarStrings.notRestorable,
          }}
          action={() => (cancelling ? cancelSession(api, key) : restoreSession(api, key))}
          onEnd={onEnd}
        >
          <p className="font-semibold">{sessionName(session)}</p>
          <p>{cancelling ? calendarStrings.cancelBody : calendarStrings.undoBody}</p>
        </ConfirmSheet>
      );
    }
  }
}

function ClosureSheet({ api, onEnd }: Props) {
  // Another one after every edit: see `unlessArrived`.
  const [closureId, setClosureId] = useState(newPersonId);
  const [label, setLabel] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [submittedOn, setSubmittedOn] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const labelRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);

  const { fullName: name } = checkName(label);
  const labelError =
    name === ''
      ? calendarStrings.labelMissing
      : name.length > LABEL_LENGTH
        ? calendarStrings.labelTooLong
        : undefined;
  const range = dayRange(DAYS_AHEAD);
  const startError = outside(startsOn, range);
  const last = startError === undefined ? addDays(startsOn, CLOSURE_DAYS - 1) : range.last;
  const endError =
    startError !== undefined
      ? undefined // One thing at a time: what the last day may be follows from the first.
      : !isCalendarDate(endsOn) // Empty, or a year of five digits, as in `outside`.
        ? enrollmentStrings.dayOutside(formatDay(startsOn), formatDay(last))
        : endsOn < startsOn
          ? calendarStrings.endsFirst
          : endsOn > last
            ? calendarStrings.tooLong
            : undefined;

  const change = useChange(
    api,
    () => addClosure(api, { closureId, startsOn, endsOn, label: name }),
    (result) => {
      if (result.saved) onEnd('saved');
      else setSubmittedOn(result.submittedOn);
    },
    onEnd,
    {
      closure_overlap: calendarStrings.closureOverlap,
      validation_failed: calendarStrings.labelInvalid,
    },
  );
  const edit = (set: (value: string) => void) => (value: string) => {
    setClosureId(newPersonId());
    setSubmittedOn(null);
    set(value);
  };
  return (
    <ChangeForm
      title={calendarStrings.newClosure}
      submit={calendarStrings.add}
      change={change}
      valid={() => {
        setChecked(true);
        if (labelError !== undefined) labelRef.current?.focus();
        else if (startError !== undefined) startRef.current?.focus();
        else if (endError !== undefined) endRef.current?.focus();
        else return true;
        return false;
      }}
      onEnd={onEnd}
    >
      {(locked) => (
        <>
          <TextField
            label={calendarStrings.label}
            help={calendarStrings.labelHelp}
            inputRef={labelRef}
            autoComplete="off"
            value={label}
            readOnly={locked}
            error={checked ? labelError : undefined}
            onChange={(event) => edit(setLabel)(event.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <DayField
              label={calendarStrings.from}
              value={startsOn}
              range={range}
              error={checked ? startError : undefined}
              locked={locked}
              inputRef={startRef}
              onChange={edit(setStartsOn)}
            />
            <DayField
              label={calendarStrings.to}
              value={endsOn}
              range={{ first: startsOn, last }}
              error={checked ? endError : undefined}
              locked={locked}
              inputRef={endRef}
              onChange={edit(setEndsOn)}
            />
          </div>
          <p className="text-ink-muted">{calendarStrings.closureEffect}</p>
          {submittedOn === null ? null : (
            <InlineAlert tone="error">
              {calendarStrings.submitted(weekdayAndDay(submittedOn))}
            </InlineAlert>
          )}
        </>
      )}
    </ChangeForm>
  );
}

function ExtraSheet({
  api,
  section,
  onEnd,
}: Props & { readonly section: { readonly sectionId: string; readonly name: string } }) {
  const [sessionId, setSessionId] = useState(newPersonId);
  const [heldOn, setHeldOn] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [checked, setChecked] = useState(false);
  const dayRef = useRef<HTMLInputElement>(null);
  const startsRef = useRef<HTMLInputElement>(null);
  const endsRef = useRef<HTMLInputElement>(null);

  // As far back as an enrolment: one that was held and never entered gets its attendance this way.
  const range = dayRange(DAYS_AHEAD);
  const dayError = outside(heldOn, range);
  const startsMinute = parseMinute(starts);
  const endsMinute = parseEnd(ends);
  const hoursError =
    startsMinute === undefined || endsMinute === undefined
      ? sectionStrings.timeMissing
      : endsMinute <= startsMinute
        ? sectionStrings.endsFirst
        : undefined;

  const change = useChange(
    api,
    () =>
      addSession(api, {
        sessionId,
        sectionId: section.sectionId,
        heldOn,
        // Only sent once every field was checked.
        startsMinute: startsMinute ?? 0,
        endsMinute: endsMinute ?? 0,
      }),
    () => onEnd('saved'),
    onEnd,
    {
      center_closed: calendarStrings.closed,
      session_overlap: calendarStrings.sessionOverlap,
      validation_failed: enrollmentStrings.dayRefused,
    },
  );
  const edit = (set: (value: string) => void) => (value: string) => {
    setSessionId(newPersonId());
    set(value);
  };
  return (
    <ChangeForm
      title={calendarStrings.extraTitle(isolate(section.name))}
      submit={calendarStrings.add}
      change={change}
      valid={() => {
        setChecked(true);
        if (dayError !== undefined) dayRef.current?.focus();
        else if (startsMinute === undefined) startsRef.current?.focus();
        else if (hoursError !== undefined) endsRef.current?.focus();
        else return true;
        return false;
      }}
      onEnd={onEnd}
    >
      {(locked) => (
        <>
          <DayField
            label={calendarStrings.date}
            value={heldOn}
            range={range}
            error={checked ? dayError : undefined}
            locked={locked}
            inputRef={dayRef}
            onChange={edit(setHeldOn)}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={sectionStrings.from}
              inputRef={startsRef}
              type="time"
              value={starts}
              readOnly={locked}
              error={checked && startsMinute === undefined ? hoursError : undefined}
              onChange={(event) => {
                if (!locked) edit(setStarts)(event.target.value);
              }}
            />
            <TextField
              label={sectionStrings.to}
              inputRef={endsRef}
              type="time"
              value={ends}
              readOnly={locked}
              error={checked && startsMinute !== undefined ? hoursError : undefined}
              onChange={(event) => {
                if (!locked) edit(setEnds)(event.target.value);
              }}
            />
          </div>
          <p className="text-ink-muted">{calendarStrings.extraEffect}</p>
        </>
      )}
    </ChangeForm>
  );
}
