import { describe, expect, it } from 'vitest';
import { addDays, centerDate, isCalendarDate } from './center-date.ts';

describe('days at the center', () => {
  it('begin at midnight in Amman, three hours before midnight UTC', () => {
    expect(centerDate(Date.parse('2027-01-04T20:59:59Z'))).toBe('2027-01-04');
    expect(centerDate(Date.parse('2027-01-04T21:00:00Z'))).toBe('2027-01-05');
    expect(centerDate(Date.parse('2027-12-31T21:00:00Z'))).toBe('2028-01-01');
  });

  it('are counted on the calendar', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(() => addDays('2027-02-30', 1)).toThrow(RangeError);
  });

  it('have one written form', () => {
    expect(isCalendarDate('2027-01-05')).toBe(true);
    for (const text of ['2027-02-30', '2027-13-01', '2027-1-5', '', '2027-01-05T00:00', 'x']) {
      expect(isCalendarDate(text), text).toBe(false);
    }
  });
});
