// A section's weekly schedule (T1.2). An edit starts tomorrow at the earliest, so today's meetings never
// change under a teacher, and it replaces an edit that has not started. What was in force is only ended.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry } from '../../audit/index.ts';
import {
  MAX_DAYS_AHEAD,
  overlapping,
  rescheduled,
  type ScheduleRequest,
  type ScheduleResult,
  timetable,
} from '../model.ts';
import { change, type Deps, openSection, type ScheduleEffect, type Scope } from './change.ts';
import { findClashes } from './clashes.ts';

const SAVED: ScheduleResult = { saved: true, clashes: [], voided: [] };

export async function setSchedule(
  deps: Deps,
  effect: ScheduleEffect,
  scope: Scope,
  caller: Principal,
  sectionId: string,
  { version, from, slots, acceptClashes, acceptVoided = false }: ScheduleRequest,
  now: number = Date.now(),
): Promise<ScheduleResult> {
  const today = centerDate(now);
  if (from > addDays(today, MAX_DAYS_AHEAD)) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'from', code: 'invalid_value' }],
    });
  }
  if (overlapping(slots)) throw new AppError(409, 'schedule_overlap');
  let result = SAVED;
  await change(deps, caller, async (repo, live) => {
    const [, rows, teachers] = await Promise.all([
      openSection(repo, sectionId, version),
      repo.slotsOf(sectionId),
      repo.teachersOf(sectionId),
    ]);
    // The page offers no earlier day: it was opened before midnight, or before the first schedule began.
    const { earliestStart, upcoming } = timetable(rows, today);
    if (from < earliestStart) throw new AppError(409, 'stale_version');
    const next = slots.map((slot) => ({ ...slot, validFrom: from, validTo: null }));
    // An edit that was waiting goes, so the days between its first one and `from` change too.
    const { overlapsExtra, voided, statements } = await effect(deps).of(sectionId, {
      from: upcoming !== null && upcoming.from < from ? upcoming.from : from,
      before: rows,
      after: rescheduled(rows, today, from, next),
    });
    if (overlapsExtra) throw new AppError(409, 'session_overlap');
    const clashes = acceptClashes
      ? []
      : await findClashes(deps, {
          sectionId,
          teacherIds: teachers.map(({ teacherId }) => teacherId),
          slots: next,
          today,
        });
    if (clashes.length > 0 || (voided.length > 0 && !acceptVoided)) {
      result = { saved: false, clashes, voided: acceptVoided ? [] : [...voided] };
      return null;
    }
    result = SAVED;
    return [
      auditEntry(
        scope,
        {
          action: 'section.schedule_changed',
          actorId: caller.personId,
          subjectId: sectionId,
          occurredAt: now,
          details: {},
        },
        {
          subject: repo.sectionWhile(
            sectionId,
            repo.all([repo.activeAtVersion(sectionId, version), live]),
          ),
        },
      ),
      ...repo.endSchedule(sectionId, today, from),
      ...slots.map((slot) => repo.addSlot(randomId(), sectionId, slot, from)),
      ...statements,
      repo.touch(sectionId, now),
    ];
  });
  return result;
}
