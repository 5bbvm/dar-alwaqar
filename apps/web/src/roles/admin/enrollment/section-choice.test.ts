// The rule for a day an admin types (T1.4, T2.1).
import { expect, it } from 'vitest';
import { formatDay } from '../../../platform/i18n/days.ts';
import { outside } from './section-choice.tsx';
import { enrollmentStrings } from './strings.ts';

it('takes a day in the range only, and never a year of five digits', () => {
  const range = { first: '2026-12-02', last: '2028-01-02' };
  const refused = enrollmentStrings.dayOutside(formatDay(range.first), formatDay(range.last));
  for (const day of ['2026-12-02', '2027-02-28', '2028-01-02']) {
    expect(outside(day, range), day).toBeUndefined();
  }
  // As text, the third and the fourth would lie inside the range.
  for (const day of ['', '2026-12-01', '20270-01-01', '2027-02-30', '2028-01-03']) {
    expect(outside(day, range), day).toBe(refused);
  }
});
