// Days at the center in words (T1.2, T1.4). A day is `YYYY-MM-DD`; nothing here reads the device's timezone.
import { centerDate } from '@dar-alwaqar/shared';
import { formatDate, formatDayMonth } from '../../platform/i18n/format.ts';

/** Noon, so it is the same day in every timezone near the center's. */
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);

export const today = (): string => centerDate(Date.now());

/** «6 أيلول 2026». */
export const formatDay = (day: string): string => formatDate(noon(day));

/** The first of two days: without its year when the second one says the same. */
export const formatFirstDay = (day: string, second: string): string =>
  day.slice(0, 4) === second.slice(0, 4) ? formatDayMonth(noon(day)) : formatDay(day);
