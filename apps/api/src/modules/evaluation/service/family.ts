// What a parent reads of the evaluations (T3.3): the grades and the note of some sessions, and the next assignment.
// Who may see them is the caller's condition, and it is part of each query.
import type { RequestScope } from '../../../platform/http/types.ts';
import type { Grades } from '../model.ts';
import { type BatchStatement, createEvaluationRepository } from '../repository.ts';
import { assignmentPlace, type Deps, notePlace, notesRing, openText } from './texts.ts';

type Scope = Pick<RequestScope, 'logger'>;

export interface GivenEvaluation extends Grades {
  readonly note: string | null;
  /** There is a note, and its text cannot be read now. */
  readonly noteUnavailable: boolean;
}

/** By session. */
export async function evaluationsFor(
  deps: Deps,
  scope: Scope,
  studentId: string,
  sessionIds: readonly string[],
  onlyIf: BatchStatement,
): Promise<ReadonlyMap<string, GivenEvaluation>> {
  if (sessionIds.length === 0) return new Map();
  const rows = await createEvaluationRepository(deps.db).given(studentId, sessionIds, onlyIf);
  const ring = notesRing(deps);
  return new Map(
    await Promise.all(
      rows.map(
        async ({ sessionId, note: sealed, ...grades }): Promise<[string, GivenEvaluation]> => {
          const place = notePlace(sessionId, studentId);
          const note = sealed === null ? null : await openText(scope, ring, sealed, place);
          return [
            sessionId,
            { ...grades, note, noteUnavailable: sealed !== null && note === null },
          ];
        },
      ),
    ),
  );
}

/** Null without one. The text is null when it cannot be read now. */
export async function nextAssignment(
  deps: Deps,
  scope: Scope,
  studentId: string,
  onlyIf: BatchStatement,
): Promise<{ readonly text: string | null; readonly givenAt: number } | null> {
  const stored = await createEvaluationRepository(deps.db).givenAssignment(studentId, onlyIf);
  if (stored === null) return null;
  const { id, givenAt, ...sealed } = stored;
  const text = await openText(scope, notesRing(deps), sealed, assignmentPlace(studentId, id));
  return { text, givenAt };
}
