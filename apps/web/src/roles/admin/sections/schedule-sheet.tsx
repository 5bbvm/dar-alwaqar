// The weekly times of a section (T1.2, screen 30): the days, one pair of hours, and the first day they hold.
// Today's meetings never change, so the first day offered is tomorrow, or today for a first schedule.
import { type FormEvent, useId, useRef, useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { formatDay } from '../days.ts';
import { type AccountEnd, CurrentData, useChange } from '../people/account-sheets.tsx';
import { Chip } from '../people/parts.tsx';
import { FlowMessage } from '../reauth-flow.tsx';
import { type Clash, type SectionPage, saveSchedule } from './sections-api.ts';
import { sectionStrings } from './strings.ts';
import { formatMinute, hoursOf, parseEnd, parseMinute } from './times.ts';

/** Which sections the teacher has at that time. Announced when it appears. */
export function Clashes({ clashes }: { readonly clashes: readonly Clash[] }) {
  if (clashes.length === 0) return null;
  return (
    <InlineAlert tone="error">
      {clashes.map((clash) => (
        <span key={JSON.stringify(clash)} className="block">
          {sectionStrings.clash(
            isolate(clash.teacherName),
            isolate(clash.sectionName),
            sectionStrings.days[clash.weekday] ?? '',
            hoursOf(clash),
          )}
        </span>
      ))}
      <span className="block">{sectionStrings.clashHint}</span>
    </InlineAlert>
  );
}

export function ScheduleSheet({
  api,
  section,
  onEnd,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly section: SectionPage;
  readonly onEnd: (end: AccountEnd) => void;
}) {
  const { current, upcoming, earliestStart } = section.timetable;
  const slots = upcoming?.slots ?? current;
  // This form has one pair of hours. Were there more, the admin types them, so none is dropped unseen.
  const [first] = new Set(slots.map(hoursOf)).size > 1 ? [] : slots;
  const [days, setDays] = useState<readonly number[]>(() => [
    ...new Set(slots.map(({ weekday }) => weekday)),
  ]);
  const [starts, setStarts] = useState(first === undefined ? '' : formatMinute(first.startsMinute));
  const [ends, setEnds] = useState(first === undefined ? '' : formatMinute(first.endsMinute));
  const [from, setFrom] = useState(upcoming?.from ?? earliestStart);
  const [clashes, setClashes] = useState<readonly Clash[]>([]);
  const [checked, setChecked] = useState(false);
  const daysRef = useRef<HTMLFieldSetElement>(null);
  const startsRef = useRef<HTMLInputElement>(null);
  const endsRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const daysErrorId = useId();

  const startsMinute = parseMinute(starts);
  const endsMinute = parseEnd(ends);
  const daysError = days.length === 0 ? sectionStrings.dayMissing : undefined;
  const hoursError =
    startsMinute === undefined || endsMinute === undefined
      ? sectionStrings.timeMissing
      : endsMinute <= startsMinute
        ? sectionStrings.endsFirst
        : undefined;
  const fromError =
    from < earliestStart ? sectionStrings.earliest(formatDay(earliestStart)) : undefined;

  const { flow, stale, cancel } = useChange(
    api,
    () =>
      saveSchedule(api, section.sectionId, {
        version: section.version,
        from,
        // Only sent once every field was checked.
        slots: days.map((weekday) => ({
          weekday,
          startsMinute: startsMinute ?? 0,
          endsMinute: endsMinute ?? 0,
        })),
        acceptClashes: clashes.length > 0,
      }),
    (result) => {
      if (result.saved) onEnd('saved');
      else setClashes(result.clashes);
    },
    onEnd,
    { schedule_overlap: sectionStrings.overlap, validation_failed: sectionStrings.dateInvalid },
  );
  const locked = flow.busy || stale;
  /** What was accepted belongs to the hours it was shown for. */
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      if (locked) return;
      setClashes([]);
      set(value);
    };
  const toggle = edit((weekday: number) =>
    setDays(
      days.includes(weekday)
        ? days.filter((day) => day !== weekday)
        : [...days, weekday].sort((a, b) => a - b),
    ),
  );
  const send = (event: FormEvent): void => {
    event.preventDefault();
    setChecked(true);
    if (daysError !== undefined) daysRef.current?.querySelector('button')?.focus();
    else if (startsMinute === undefined) startsRef.current?.focus();
    else if (hoursError !== undefined) endsRef.current?.focus();
    else if (fromError !== undefined) fromRef.current?.focus();
    else void flow.confirm();
  };
  const submit = clashes.length > 0 ? sectionStrings.saveAnyway : sectionStrings.saveTimes;

  return (
    <Sheet title={sectionStrings.timesOf(isolate(section.name))} onClose={cancel} busy={flow.busy}>
      <form noValidate onSubmit={send} className="flex flex-col gap-4">
        <fieldset
          ref={daysRef}
          aria-describedby={checked && daysError !== undefined ? daysErrorId : undefined}
          className="flex flex-col gap-1"
        >
          <legend className="mb-1 text-sm font-semibold">{sectionStrings.daysLabel}</legend>
          <div className="flex flex-wrap gap-2">
            {sectionStrings.days.map((day, weekday) => (
              <Chip key={day} on={days.includes(weekday)} onClick={() => toggle(weekday)}>
                {day}
              </Chip>
            ))}
          </div>
          {checked && daysError !== undefined ? (
            <p id={daysErrorId} className="text-sm text-danger">
              {daysError}
            </p>
          ) : null}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={sectionStrings.from}
            inputRef={startsRef}
            type="time"
            value={starts}
            readOnly={locked}
            error={checked && startsMinute === undefined ? hoursError : undefined}
            onChange={(event) => edit(setStarts)(event.target.value)}
          />
          <TextField
            label={sectionStrings.to}
            inputRef={endsRef}
            type="time"
            value={ends}
            readOnly={locked}
            error={checked && startsMinute !== undefined ? hoursError : undefined}
            onChange={(event) => edit(setEnds)(event.target.value)}
          />
        </div>
        <TextField
          label={sectionStrings.startsOn}
          help={sectionStrings.earliest(formatDay(earliestStart))}
          inputRef={fromRef}
          type="date"
          min={earliestStart}
          value={from}
          readOnly={locked}
          error={checked ? fromError : undefined}
          onChange={(event) => edit(setFrom)(event.target.value)}
        />
        <Clashes clashes={clashes} />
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
