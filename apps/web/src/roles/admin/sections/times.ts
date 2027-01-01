// A weekly schedule as words, and as an admin types it (T1.2). Minutes count from midnight at the center.
import { formatMinute } from '../../../platform/i18n/days.ts';
import type { Slot } from './sections-api.ts';
import { sectionStrings } from './strings.ts';

export function parseMinute(text: string): number | undefined {
  const parts = /^(\d{2}):(\d{2})/.exec(text);
  return parts === null ? undefined : Number(parts[1]) * 60 + Number(parts[2]);
}

/** Midnight as an end is the end of the day. */
export const parseEnd = (text: string): number | undefined =>
  parseMinute(text) === 0 ? 1440 : parseMinute(text);

export const hoursOf = ({ startsMinute, endsMinute }: Omit<Slot, 'weekday'>): string =>
  sectionStrings.between(formatMinute(startsMinute), formatMinute(endsMinute));

export interface Meeting {
  /** «الأحد والاثنين». */
  readonly days: string;
  readonly startsMinute: number;
  readonly endsMinute: number;
}

/** The days that share their hours, together. */
export function meetings(slots: readonly Slot[]): Meeting[] {
  const groups = new Map<string, Slot[]>();
  for (const slot of slots) groups.set(hoursOf(slot), [...(groups.get(hoursOf(slot)) ?? []), slot]);
  return [...groups.values()].flatMap((group) => {
    const [first] = group;
    if (first === undefined) return [];
    const days = group.map(({ weekday }) => sectionStrings.days[weekday] ?? '');
    return [{ ...first, days: days.join(sectionStrings.and) }];
  });
}
