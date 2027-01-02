// What the evaluation module above this one needs (T2.4): a student's status in a submitted session, for whoever
// may act on it; and what attendance asks that module before it marks an evaluated student absent.
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { type SessionKey, windowOf } from '../../calendar/index.ts';
import { activeStudent } from '../../people/index.ts';
import type { AttendanceStatus } from '../model.ts';
import { type BatchStatement, createAttendanceRepository } from '../repository.ts';
import { type ActorIn, type Deps, sessionFor, stillMay } from './actor.ts';

export type EvaluationUse = (deps: Deps) => {
  /** The version of each evaluation in this session, by student. */
  readonly versionsIn: (sessionId: string) => Promise<ReadonlyMap<string, number>>;
  /** The version of one student's evaluation; null without one. */
  readonly versionOf: (sessionId: string, studentId: string) => Promise<number | null>;
  /** A condition: it is still that version; null: there is still none. */
  readonly isAt: (sessionId: string, studentId: string, version: number | null) => BatchStatement;
  readonly remove: (sessionId: string, studentId: string) => BatchStatement;
};

/** The statuses of a student who was in class. */
const ATTENDED: readonly AttendanceStatus[] = ['present', 'late'];
export const attended = (status: AttendanceStatus): boolean => ATTENDED.includes(status);

export interface MarkedStudent {
  readonly sessionId: string;
  readonly status: AttendanceStatus;
  /** The caller may write now. */
  readonly inTime: boolean;
  /** When the teacher's time ends. What is written later alarms nobody. */
  readonly closesAt: number;
  /** For every batch: signed in with this role, and the account active. */
  readonly live: BatchStatement;
  /** For every batch: the student attended and was not erased, and the caller may still act. */
  readonly conditions: readonly BatchStatement[];
}

/** One student's status in a submitted session. The same 404 for everything the caller may not see. */
export async function markedStudent(
  deps: Deps,
  actorIn: ActorIn,
  caller: Principal,
  key: SessionKey,
  studentId: string,
  now: number,
): Promise<MarkedStudent> {
  const repo = createAttendanceRepository(deps.db);
  const actor = actorIn(deps, caller, key.sectionId);
  const { session } = await sessionFor(deps, repo, actor, key);
  if (session.status !== 'submitted' || session.rowId === null) {
    throw new AppError(404, 'not_found');
  }
  const active = activeStudent(deps, studentId);
  const [mark, exists] = await Promise.all([
    repo.markOf(session.rowId, studentId),
    repo.holds(active),
  ]);
  if (mark === null || !exists) throw new AppError(404, 'not_found');
  return {
    sessionId: session.rowId,
    status: mark.status,
    inTime: actor.inTime(windowOf(session), now),
    closesAt: windowOf(session).closesAt,
    live: actor.live,
    conditions: [repo.hasStatus(session.rowId, studentId, ATTENDED), active, ...stillMay(actor)],
  };
}
