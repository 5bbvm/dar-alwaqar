// A weekly schedule as words, and as an admin types it (T1.2). Minutes count from midnight at the center.
import { formatDate } from '../../../platform/i18n/format.ts';
import type { Slot } from './sections-api.ts';
import { sectionStrings } from './strings.ts';

const pad = (value: number): string => String(value).padStart(2, '0');

/** `HH:MM`, as the browser's time field writes it. The end of the day is midnight. */
export const formatMinute = (minute: number): string =>
  `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;

export function parseMinute(text: string): number | undefined {
  const parts = /^(\d{2}):(\d{2})/.exec(text);
  return parts === null ? undefined : Number(parts[1]) * 60 + Number(parts[2]);
}

/** Midnight as an end is the end of the day. */
export const parseEnd = (text: string): number | undefined =>
  parseMinute(text) === 0 ? 1440 : parseMinute(text);

export const hoursOf = ({ startsMinute, endsMinute }: Omit<Slot, 'weekday'>): string =>
  sectionStrings.between(formatMinute(startsMinute), formatMinute(endsMinute));

/** A day `YYYY-MM-DD` in words. Noon, so it is the same day in every timezone near the center's. */
export const formatDay = (day: string): string => formatDate(new Date(`${day}T12:00:00Z`));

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
