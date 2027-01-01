// The section and the first day in it (T1.4, screens 22 and 26): what a new student, enrolling and
// transferring share.
import { addDays, isCalendarDate } from '@dar-alwaqar/shared';
import type { ReactNode, Ref } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { formatDay, today } from '../../../platform/i18n/days.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { useRead, useReload } from '../queries.tsx';
import { readSections, type SectionList } from '../sections/sections-api.ts';
import { SelectField } from '../select-field.tsx';
import { enrollmentStrings } from './strings.ts';

/** How far back the server takes a day. */
const MAX_DAYS_BACK = 30;

export interface DayRange {
  readonly first: string;
  readonly last: string;
}

/** From 30 days ago, or `earliest` when that is later, to today or `ahead` days later. */
export function dayRange(ahead = 0, earliest = ''): DayRange {
  const now = today();
  const back = addDays(now, -MAX_DAYS_BACK);
  return { first: earliest > back ? earliest : back, last: addDays(now, ahead) };
}

export const outside = (day: string, { first, last }: DayRange): string | undefined =>
  // An empty field, or a year of five digits, is no day at all.
  !isCalendarDate(day) || day < first || day > last
    ? enrollmentStrings.dayOutside(formatDay(first), formatDay(last))
    : undefined;

export function DayField({
  label,
  help,
  value,
  range,
  error,
  locked,
  inputRef,
  onChange,
}: {
  readonly label: string;
  readonly help?: string;
  readonly value: string;
  readonly range: DayRange;
  readonly error?: string | undefined;
  readonly locked: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly onChange: (day: string) => void;
}) {
  return (
    <TextField
      label={label}
      help={help}
      {...(inputRef === undefined ? {} : { inputRef })}
      type="date"
      min={range.first}
      max={range.last}
      value={value}
      readOnly={locked}
      error={error}
      onChange={(event) => {
        if (!locked) onChange(event.target.value);
      }}
    />
  );
}

export interface ChosenSection {
  readonly sectionId: string;
  readonly name: string;
}

/** After a section was refused because it is gone: the list to choose from is read again. */
export const useSectionsReload = (): (() => void) => useReload('sections');

/** The active sections, but `except`; what is shown with them waits until they are read. */
export function SectionSelect({
  api,
  label,
  empty,
  except,
  value,
  error,
  locked,
  selectRef,
  onChoose,
  children,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly label: string;
  /** The choice of no section. */
  readonly empty: string;
  readonly except?: string | undefined;
  readonly value: ChosenSection | null;
  readonly error?: string | undefined;
  readonly locked: boolean;
  readonly selectRef?: Ref<HTMLSelectElement>;
  readonly onChoose: (section: ChosenSection | null) => void;
  readonly children?: ReactNode;
}) {
  const { state, reload } = useRead<SectionList>('sections', () => readSections(api));
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return <LoadFailure message={state.message} onRetry={() => void reload()} />;
  }
  const sections = state.data.sections.filter(
    ({ status, sectionId }) => status === 'active' && sectionId !== except,
  );
  if (sections.length === 0) return <p>{enrollmentStrings.noSection}</p>;
  return (
    <>
      <SelectField
        label={label}
        options={[
          { value: '', label: empty },
          ...sections.map(({ sectionId, name }) => ({ value: sectionId, label: name })),
        ]}
        value={value?.sectionId ?? ''}
        error={error}
        disabled={locked}
        selectRef={selectRef}
        onChoose={(id) => onChoose(sections.find(({ sectionId }) => sectionId === id) ?? null)}
      />
      {children}
    </>
  );
}
