// What the teacher chose on an attendance list: the exceptions only, by student (T2.2).
import { isolate } from '../../platform/i18n/format.ts';
import type { Exception, Exceptions, Student } from './session-api.ts';
import { attendanceStrings as text } from './strings.ts';

/** In the order the summary names them. */
export const EXCEPTIONS: readonly Exception[] = ['absent', 'late', 'excused'];
export type Chosen = ReadonlyMap<string, Exception>;

/** A second tap on the same choice takes it back. */
export function toggled(chosen: Chosen, studentId: string, status: Exception): Chosen {
  const next = new Map(chosen);
  if (next.get(studentId) === status) next.delete(studentId);
  else next.set(studentId, status);
  return next;
}

/** Only for students who are on the list: it may have changed since. */
export const onList = (students: readonly Student[], chosen: Chosen): Chosen =>
  new Map([...chosen].filter(([id]) => students.some(({ studentId }) => studentId === id)));

export const toExceptions = (chosen: Chosen): Exceptions =>
  [...chosen].map(([studentId, status]) => ({ studentId, status }));

export const nameList = (names: readonly string[]): string => names.map(isolate).join('، ');

/** «غائب: 2 · متأخر: 1», with «حاضر: 20» at the end when `all`. */
export function summary(students: readonly Student[], chosen: Chosen, all = false): string {
  if (chosen.size === 0) return text.everyone;
  const counts = EXCEPTIONS.map(
    (status) => [status, [...chosen.values()].filter((one) => one === status).length] as const,
  ).filter(([, count]) => count > 0);
  return [...counts, ...(all ? [['present', students.length - chosen.size] as const] : [])]
    .map(([status, count]) => `${text.statuses[status]}: ${count}`)
    .join(' · ');
}

export const whoIs = (students: readonly Student[], chosen: Chosen) =>
  EXCEPTIONS.map((status) => ({
    status,
    names: nameList(
      students
        .filter(({ studentId }) => chosen.get(studentId) === status)
        .map(({ fullName }) => fullName),
    ),
  })).filter(({ names }) => names !== '');
