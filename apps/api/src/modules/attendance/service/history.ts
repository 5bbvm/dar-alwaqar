// One student's sessions with their status, for the parents' module above (T3.3). Who may see them is the caller's
// condition, and it is part of the query.
import type { BatchStatement, HeldSession } from '../repository.ts';
import { createAttendanceRepository } from '../repository.ts';
import type { Deps } from './actor.ts';

export type { HeldSession };
/** Where a page ended. Nobody is in two sections on one day (0014), so a start names one session. */
export type Place = Pick<HeldSession, 'heldOn' | 'startsMinute'>;

export const historyOf = (
  deps: Deps,
  studentId: string,
  onlyIf: BatchStatement,
  before: Place | null,
  limit: number,
): Promise<HeldSession[]> =>
  createAttendanceRepository(deps.db).historyOf(studentId, onlyIf, before, limit);
