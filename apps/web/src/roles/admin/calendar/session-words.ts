// One class session in words (T2.1).

import { formatMinute, weekdayAndDay } from '../../../platform/i18n/days.ts';
import { sectionStrings } from '../sections/strings.ts';

/** «الاثنين 11 كانون الثاني 2027، 16:00». */
export const sessionName = (session: {
  readonly heldOn: string;
  readonly startsMinute: number;
}): string =>
  sectionStrings.dayAt(weekdayAndDay(session.heldOn), formatMinute(session.startsMinute));
