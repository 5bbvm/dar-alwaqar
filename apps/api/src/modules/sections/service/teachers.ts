// Who teaches a section (T1.2). An assignment opens the children's records to someone, so its conditions
// are in the batch that writes it, as a parent's link (D-126).
import { centerDate } from '@dar-alwaqar/shared';
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { activeWithRole } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import type { ClashResult } from '../model.ts';
import {
  type BatchStatement,
  createSectionsRepository,
  type SectionTeacher,
} from '../repository.ts';
import { change, type Deps, openSection, type Scope } from './change.ts';
import { findClashes } from './clashes.ts';

const SAVED: ClashResult = { saved: true, clashes: [] };

/** Repeating it changes nothing. */
export async function assignTeacher(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  target: SectionTeacher,
  acceptClashes: boolean,
  now: number = Date.now(),
): Promise<ClashResult> {
  const { sectionId, teacherId } = target;
  const today = centerDate(now);
  let result = SAVED;
  await change(deps, caller, async (repo, live) => {
    const [section, teachers] = await Promise.all([
      openSection(repo, sectionId),
      repo.teachersOf(sectionId),
    ]);
    if (teachers.some((teacher) => teacher.teacherId === teacherId)) return null;
    const teacher = activeWithRole(deps, teacherId, 'teacher');
    if (!(await repo.holds(teacher))) throw new AppError(409, 'teacher_unavailable');
    if (!acceptClashes) {
      const rows = await repo.slotsOf(sectionId);
      const clashes = await findClashes(deps, {
        sectionId,
        teacherIds: [teacherId],
        slots: rows.filter(({ validTo }) => validTo === null || validTo > today),
        today,
      });
      if (clashes.length > 0) {
        result = { saved: false, clashes };
        return null;
      }
    }
    const onlyIf = repo.all([repo.activeAtVersion(sectionId, section.version), teacher, live]);
    return [
      auditEntry(
        scope,
        {
          action: 'section.teacher_assigned',
          actorId: caller.personId,
          subjectId: sectionId,
          occurredAt: now,
          details: { teacherId },
        },
        { subject: repo.sectionWhile(sectionId, onlyIf) },
      ),
      repo.assign(target, now),
      repo.touch(sectionId, now),
    ];
  });
  return result;
}

/** Ends a teacher's access to a section at once, whatever became of their account. */
export async function removeTeacher(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  target: SectionTeacher,
  now: number = Date.now(),
): Promise<void> {
  const { sectionId, teacherId } = target;
  await change(deps, caller, async (repo, live) => {
    const [section, teachers] = await Promise.all([
      repo.find(sectionId),
      repo.teachersOf(sectionId),
    ]);
    if (section === null) throw new AppError(404, 'not_found');
    // An archived section has no teachers left.
    if (!teachers.some((teacher) => teacher.teacherId === teacherId)) return null;
    const onlyIf = repo.all([repo.activeAtVersion(sectionId, section.version), live]);
    return [
      auditEntry(
        scope,
        {
          action: 'section.teacher_removed',
          actorId: caller.personId,
          subjectId: sectionId,
          occurredAt: now,
          details: { teacherId },
        },
        { subject: repo.sectionWhile(sectionId, onlyIf) },
      ),
      repo.unassign(target),
      repo.touch(sectionId, now),
    ];
  });
}

/**
 * Removes a teacher whom a restore brought back (T2.0b, D-131), whatever became of the section. Only the
 * restore module's job calls it, while the service is closed.
 */
export async function removeTeacherAgain(
  deps: Deps,
  scope: Scope,
  target: SectionTeacher,
  now: number,
): Promise<'done' | 'unchanged'> {
  const { sectionId, teacherId } = target;
  const repo = createSectionsRepository(deps.db);
  const removed = await repo.commit([
    auditEntry(
      scope,
      {
        action: 'section.teacher_removed',
        actorId: null,
        subjectId: sectionId,
        occurredAt: now,
        details: { teacherId },
      },
      { subject: repo.sectionWhile(sectionId, repo.assigned(target)) },
    ),
    repo.unassign(target),
    repo.touch(sectionId, now),
  ]);
  return removed ? 'done' : 'unchanged';
}

/** A condition for another module's batch: the person teaches no section, so the role can go. */
export const teachesNothing = (deps: Deps, teacherId: string): BatchStatement =>
  createSectionsRepository(deps.db).teachesNothing(teacherId);

/**
 * The assignments' erasure participant (D-089, D-119): both modes delete them, because an assignment is an
 * access and not a history.
 */
export function createSectionTeachersErasure(deps: Deps): ErasureParticipant {
  const { unassignEverywhere } = createSectionsRepository(deps.db);
  return {
    name: 'section-teachers',
    columns: [{ table: 'section_teachers', column: 'teacher_id', kind: 'subject' }],
    anonymise: async (personId) => [unassignEverywhere(personId)],
    hardDelete: async (personId) => [unassignEverywhere(personId)],
  };
}
