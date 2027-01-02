// Who is whose parent (T1.3b, D-126). A link shows a child's whole record to someone, so its conditions are
// in the batch that writes it: the child was not erased, the parent has an active account with the parent
// role, and the caller is still an admin with a live session.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { activeWithRole, liveAdmin, type RoleUse } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import { activeStudent } from '../../people/index.ts';
import { teachesNothing } from '../../sections/index.ts';
import { type BatchStatement, createEnrollmentRepository, type Link } from '../repository.ts';

export type { Link };

type Deps = Pick<AppDeps, 'db'>;
type Scope = Pick<RequestScope, 'trace'>;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** A condition: this person can be linked as a parent now. */
export const linkable = (deps: Deps, guardianId: string): BatchStatement =>
  activeWithRole(deps, guardianId, 'parent');

/** The link and its audit entry, for a batch whose guard already checked both people. */
export function linkStatements(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  link: Link,
  now: number,
): BatchStatement[] {
  return [
    createEnrollmentRepository(deps.db).link(link, now),
    auditEntry(scope, {
      action: 'guardian.linked',
      actorId: caller.personId,
      subjectId: link.studentId,
      occurredAt: now,
      details: { guardianId: link.guardianId },
    }),
  ];
}

/**
 * Links or unlinks an existing student and a parent. Repeating it changes nothing. A link that exists can
 * always be removed, whatever became of the parent's account or of the child.
 */
export async function setGuardian(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  link: Link,
  wanted: boolean,
  now: number = Date.now(),
): Promise<void> {
  const repo = createEnrollmentRepository(deps.db);
  const student = activeStudent(deps, link.studentId);
  const live = liveAdmin(deps, caller);
  const parent = linkable(deps, link.guardianId);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const state = await repo.linkState(link, student);
    if (!state.student && (wanted || !state.linked)) throw new AppError(404, 'not_found');
    if (state.linked === wanted) return;
    const onlyIf = repo.all(
      wanted ? [student, parent, repo.notLinked(link), live] : [repo.linked(link), live],
    );
    const saved = await repo.commit([
      auditEntry(
        scope,
        {
          action: wanted ? 'guardian.linked' : 'guardian.unlinked',
          actorId: caller.personId,
          subjectId: link.studentId,
          occurredAt: now,
          details: { guardianId: link.guardianId },
        },
        { subject: repo.personWhile(link.studentId, onlyIf) },
      ),
      wanted ? repo.link(link, now) : repo.unlink(link),
    ]);
    if (saved) return;
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
    if (wanted && !(await repo.holds(parent))) throw new AppError(409, 'guardian_unavailable');
  }
  throw new AppError(409, 'stale_version');
}

/**
 * Removes a link that a restore brought back (T2.0b, D-131). Only the restore module's job calls it, while the
 * service is closed.
 */
export async function unlinkAgain(
  deps: Deps,
  scope: Scope,
  link: Link,
  now: number,
): Promise<'done' | 'unchanged'> {
  const repo = createEnrollmentRepository(deps.db);
  const removed = await repo.commit([
    auditEntry(
      scope,
      {
        action: 'guardian.unlinked',
        actorId: null,
        subjectId: link.studentId,
        occurredAt: now,
        details: { guardianId: link.guardianId },
      },
      { subject: repo.personWhile(link.studentId, repo.linked(link)) },
    ),
    repo.unlink(link),
  ]);
  return removed ? 'done' : 'unchanged';
}

/** For another module's statement: a SELECT of (student, guardian) of every current link (T3.1). */
export const currentLinks = (deps: Deps): BatchStatement =>
  createEnrollmentRepository(deps.db).currentLinks();

/** A condition: this child is linked to this parent now. Every read of a child's record for a parent asks it (T3.3). */
export const isChildOf = (deps: Deps, studentId: string, guardianId: string): BatchStatement =>
  createEnrollmentRepository(deps.db).linked({ studentId, guardianId });

/** The children linked to this parent now, in the order they were linked (T3.3). */
export const childrenOf = async (deps: Deps, guardianId: string): Promise<readonly string[]> =>
  (await createEnrollmentRepository(deps.db).linksOf([guardianId]))
    .filter((link) => link.guardianId === guardianId)
    .map(({ studentId }) => studentId);

/** The links of these people, as the child or as the parent; without IDs, every link. */
export const guardianLinks = (
  deps: Deps,
  ids: readonly string[] | null = null,
): Promise<readonly Link[]> => {
  const repo = createEnrollmentRepository(deps.db);
  return ids === null ? repo.allLinks() : repo.linksOf(ids);
};

/**
 * The accounts module's question: the parent role stays while the person is linked to a child, and the
 * teacher role while they teach a section.
 */
export const createRoleUse: RoleUse = (deps) => {
  const repo = createEnrollmentRepository(deps.db);
  return {
    unused: (personId, role) => {
      if (role === 'parent') return repo.hasNoChild(personId);
      return role === 'teacher' ? teachesNothing(deps, personId) : repo.always();
    },
  };
};

/**
 * The links' erasure participant (D-089, D-119): both modes delete every link of the person, as the child
 * and as the parent, because a link is an access and not a history.
 */
export function createGuardianshipsErasure(deps: Deps): ErasureParticipant {
  const { unlinkEverywhere } = createEnrollmentRepository(deps.db);
  return {
    name: 'guardianships',
    columns: [
      { table: 'guardianships', column: 'student_id', kind: 'subject' },
      { table: 'guardianships', column: 'guardian_id', kind: 'subject' },
    ],
    anonymise: async (personId) => unlinkEverywhere(personId),
    hardDelete: async (personId) => unlinkEverywhere(personId),
  };
}
