// Days and times at the center in words (T1.2, T1.4). A day is `YYYY-MM-DD`; nothing here reads the device's timezone.
import { centerDate } from '@dar-alwaqar/shared';
import { formatDate, formatDayMonth, formatWeekday } from './format.ts';

/** Noon, so it is the same day in every timezone near the center's. */
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);

export const today = (): string => centerDate(Date.now());

/** «6 أيلول 2026». */
export const formatDay = (day: string): string => formatDate(noon(day));

/** The first of two days: without its year when the second one says the same. */
export const formatFirstDay = (day: string, second: string): string =>
  day.slice(0, 4) === second.slice(0, 4) ? formatDayMonth(noon(day)) : formatDay(day);

/** «الاثنين 11 كانون الثاني 2027». */
export const weekdayAndDay = (day: string): string =>
  `${formatWeekday(noon(day))} ${formatDay(day)}`;

const pad = (value: number): string => String(value).padStart(2, '0');

/** Minutes from midnight as `HH:MM`, as the browser's time field writes it. The end of the day is midnight. */
export const formatMinute = (minute: number): string =>
  `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;
