// Days at the center (T1.2, D-128): its timezone is Asia/Amman, whatever the device's or the server's. A
// day is written `YYYY-MM-DD`, so days compare as text.
const CENTER_TIME_ZONE = 'Asia/Amman';

const PARTS = /* @__PURE__ */ new Intl.DateTimeFormat('en-US', {
  timeZone: CENTER_TIME_ZONE,
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The day it is at the center at this moment. */
export function centerDate(at: number): string {
  const parts = new Map(PARTS.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}`;
}

/** Whether the text is a real day in the one written form: no 30 February, no single digits. */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const at = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(text);
}

/** The day `days` later. It counts calendar days, never hours: a day at the center may not have 24. */
export function addDays(date: string, days: number): string {
  if (!isCalendarDate(date)) throw new RangeError('Not a calendar date.');
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const WALL = /* @__PURE__ */ new Intl.DateTimeFormat('en-US', {
  timeZone: CENTER_TIME_ZONE,
  calendar: 'gregory',
  numberingSystem: 'latn',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** How far the center's clock is ahead of UTC at this moment, in milliseconds. */
function centerOffset(at: number): number {
  const parts = new Map(WALL.formatToParts(at).map(({ type, value }) => [type, value]));
  const wall = `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}T${parts.get('hour')}:${parts.get('minute')}:00Z`;
  return Date.parse(wall) - Math.floor(at / 60_000) * 60_000;
}

/** The moment the center's clock shows `minute` minutes from midnight on this day. 1440 is the next midnight. */
export function centerTime(date: string, minute: number): number {
  if (!isCalendarDate(date)) throw new RangeError('Not a calendar date.');
  const wall = Date.parse(`${date}T00:00:00Z`) + minute * 60_000;
  // The offset at the first guess may be another one than at the answer, when the clock changed between them.
  const guess = wall - centerOffset(wall);
  return wall - centerOffset(guess);
}
