// A student's evaluation in one session (T2.4): by the section's teachers until 48 hours after the class, by an
// admin at any time. It is written together with its audit entry, or not at all.
import { cleanText, NOTE_MAX_LENGTH } from '@dar-alwaqar/shared';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import {
  asAdmin,
  asTeacher,
  attended,
  type EvaluationUse,
  markedStudent,
} from '../../attendance/index.ts';
import { auditEntry } from '../../audit/index.ts';
import type { SessionKey } from '../../calendar/index.ts';
import { announceEvaluation } from '../../notifications/index.ts';
import { getPersonNames } from '../../people/index.ts';
import { armPush } from '../../push/index.ts';
import {
  type Grades,
  type SaveEvaluationRequest,
  type StudentEvaluation,
  SUBJECTS,
} from '../model.ts';
import {
  type BatchStatement,
  createEvaluationRepository,
  type StoredEvaluation,
} from '../repository.ts';
import { assignmentFor } from './assign.ts';
import { type Deps, notePlace, notesRing, openText, sealText } from './texts.ts';

type Scope = RequestScope;

/** Who acts, as for the attendance itself. */
const ACTORS = { teacher: asTeacher, admin: asAdmin } as const;
type ActingRole = keyof typeof ACTORS;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** What attendance asks before it marks someone absent. */
export const createEvaluationUse: EvaluationUse = (deps) => {
  const { versionsIn, isAt, remove, find } = createEvaluationRepository(deps.db);
  return {
    versionsIn,
    isAt,
    remove,
    versionOf: async (sessionId, studentId) => (await find(sessionId, studentId))?.version ?? null,
  };
};

const noteOf = (deps: Deps, scope: Scope, { note }: StoredEvaluation, place: string) =>
  note === null ? null : openText(scope, notesRing(deps), note, place);

/** The student with their evaluation; for a teacher who has them now, the next assignment too. */
export async function studentEvaluation(
  deps: Deps,
  scope: Scope,
  role: ActingRole,
  caller: Principal,
  key: SessionKey,
  studentId: string,
  now: number = Date.now(),
): Promise<StudentEvaluation> {
  const marked = await markedStudent(deps, ACTORS[role], caller, key, studentId, now);
  const [stored, [person], assigned] = await Promise.all([
    createEvaluationRepository(deps.db).find(marked.sessionId, studentId),
    getPersonNames(deps, [studentId]),
    assignmentFor(deps, scope, caller, studentId, now),
  ]);
  if (person === undefined) throw new AppError(404, 'not_found');
  const note =
    stored === null
      ? null
      : await noteOf(deps, scope, stored, notePlace(marked.sessionId, studentId));
  return {
    studentId,
    fullName: person.fullName,
    status: marked.status,
    evaluation:
      stored === null
        ? null
        : {
            memorization: stored.memorization,
            tajweed: stored.tajweed,
            behavior: stored.behavior,
            note,
            noteUnavailable: stored.note !== null && note === null,
            version: stored.version,
          },
    ...assigned,
  };
}

interface Content extends Grades {
  readonly note: string | null;
}

/** In its stored form. Refuses a text that is too long, and an evaluation that says nothing. */
function contentOf({
  note: typed,
  memorization,
  tajweed,
  behavior,
}: SaveEvaluationRequest): Content {
  const note = typed === null ? null : cleanText(typed, NOTE_MAX_LENGTH);
  if (note === undefined) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'note', code: 'invalid_value' }],
    });
  }
  const content = { memorization, tajweed, behavior, note };
  if (Object.values(content).every((value) => value === null)) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: '(root)', code: 'custom' }],
    });
  }
  return content;
}

/** The batch, or null when everything is so already. Throws the refusal. */
async function plan(
  deps: Deps,
  scope: Scope,
  role: ActingRole,
  caller: Principal,
  key: SessionKey,
  studentId: string,
  content: Content,
  version: number | null,
  now: number,
): Promise<{ readonly live: BatchStatement; readonly statements: BatchStatement[] | null }> {
  const repo = createEvaluationRepository(deps.db);
  const marked = await markedStudent(deps, ACTORS[role], caller, key, studentId, now);
  const { sessionId, live } = marked;
  const place = notePlace(sessionId, studentId);
  const stored = await repo.find(sessionId, studentId);
  const before =
    stored === null ? null : { ...stored, note: await noteOf(deps, scope, stored, place) };
  // Saving would put something over a text that nobody can read now, and that its key can bring back.
  if (stored !== null && stored.note !== null && before?.note === null) {
    throw new AppError(503, 'service_unavailable');
  }
  const fields = [...SUBJECTS, 'note' as const].filter(
    (field) => before?.[field] !== content[field],
  );
  // The answer to the first try was lost, or a colleague wrote the same. Before the time is checked.
  const next = (version ?? 0) + 1;
  if (before !== null && fields.length === 0 && [version, next].includes(before.version)) {
    return { live, statements: null };
  }
  // Marked absent since the page was read.
  if (!attended(marked.status)) throw new AppError(409, 'stale_version');
  if (!marked.inTime) throw new AppError(409, 'session_not_open');
  if ((before?.version ?? null) !== version) throw new AppError(409, 'stale_version');
  const sealed =
    content.note === null ? null : await sealText(notesRing(deps), content.note, place);
  const session = {
    sectionId: key.sectionId,
    heldOn: key.heldOn,
    startsMinute: key.startsMinute,
  };
  const entry = { actorId: caller.personId, subjectId: studentId, occurredAt: now };
  const write = before === null ? repo.insert : repo.update;
  return {
    live,
    statements: [
      auditEntry(
        scope,
        before === null
          ? { action: 'evaluation.saved', ...entry, details: session }
          : { action: 'evaluation.corrected', ...entry, details: { ...session, fields } },
        {
          subject: repo.subjectWhile(
            studentId,
            repo.all([repo.isAt(sessionId, studentId, version), ...marked.conditions]),
          ),
        },
      ),
      write(sessionId, studentId, content, sealed, now),
      announceEvaluation(deps, sessionId, studentId, now),
      ...armPush(deps, sessionId, marked.closesAt, now),
    ],
  };
}

export async function saveEvaluation(
  deps: Deps,
  scope: Scope,
  role: ActingRole,
  caller: Principal,
  key: SessionKey,
  studentId: string,
  request: SaveEvaluationRequest,
  now: number = Date.now(),
): Promise<void> {
  const repo = createEvaluationRepository(deps.db);
  const content = contentOf(request);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const { live, statements } = await plan(
      deps,
      scope,
      role,
      caller,
      key,
      studentId,
      content,
      request.version,
      now,
    );
    if (statements === null || (await repo.commit(statements))) return;
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}
