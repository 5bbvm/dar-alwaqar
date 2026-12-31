// One class session in words (T2.1).
import { formatDay } from '../days.ts';
import { sectionStrings } from '../sections/strings.ts';
import { formatMinute } from '../sections/times.ts';

/** «الاثنين 11 كانون الثاني 2027». */
export const weekdayAndDay = (day: string): string =>
  `${sectionStrings.days[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? ''} ${formatDay(day)}`;

/** «الاثنين 11 كانون الثاني 2027، 16:00». */
export const sessionName = (session: {
  readonly heldOn: string;
  readonly startsMinute: number;
}): string =>
  sectionStrings.dayAt(weekdayAndDay(session.heldOn), formatMinute(session.startsMinute));
