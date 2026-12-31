// Days at the center, in the test's own words: the app's formatter is what they check (T2.1).
import { centerDate } from '@dar-alwaqar/shared';
import { sectionStrings } from '../../src/roles/admin/sections/strings.ts';

/** `YYYY-MM-DD`. */
export const today = (): string => centerDate(Date.now());

const longDate = new Intl.DateTimeFormat('ar-JO-u-nu-latn', { dateStyle: 'long', timeZone: 'UTC' });

/** «الاثنين 11 كانون الثاني 2027». */
export function weekdayAndDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return `${sectionStrings.days[date.getUTCDay()] ?? ''} ${longDate.format(date)}`;
}
