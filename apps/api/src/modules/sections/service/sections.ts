// Creating, correcting and archiving a section (T1.2). A section is never deleted, and never reopened.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry } from '../../audit/index.ts';
import { NewPersonSchema } from '../../people/index.ts';
import { normalizeLink } from '../../settings/index.ts';
import {
  type CreateSectionRequest,
  SECTION_NAME_MAX_LENGTH,
  type UpdateSectionRequest,
} from '../model.ts';
import type { SectionFields } from '../repository.ts';
import {
  change,
  type Deps,
  openSection,
  type ScheduleEffect,
  type Scope,
  type SectionUse,
} from './change.ts';

/** The name in one form, by the same rule as a person's; the link as the settings store theirs. */
function valid({ name, gender, groupLink }: SectionFields): SectionFields {
  const invalid = (path: string) =>
    new AppError(422, 'validation_failed', { issues: [{ path, code: 'invalid_format' }] });
  const parsed = NewPersonSchema.shape.fullName.safeParse(name);
  if (!parsed.success || parsed.data.length > SECTION_NAME_MAX_LENGTH) throw invalid('name');
  const link = groupLink === null ? null : normalizeLink(groupLink);
  if (groupLink !== null && link === null) throw invalid('groupLink');
  return { name: parsed.data, gender, groupLink: link };
}

export async function createSection(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  request: CreateSectionRequest,
  now: number = Date.now(),
): Promise<void> {
  const { sectionId } = request;
  const section = valid(request);
  await change(deps, caller, async (repo, live) => {
    const unknown = repo.unknown(sectionId);
    const free = repo.nameFree(section.name, sectionId);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    if (!(await repo.holds(free))) throw new AppError(409, 'name_taken');
    return [
      auditEntry(
        scope,
        {
          action: 'section.created',
          actorId: caller.personId,
          subjectId: sectionId,
          occurredAt: now,
          details: {},
        },
        { subject: repo.sectionWhile(sectionId, repo.all([unknown, free, live])) },
      ),
      repo.create(sectionId, section, now),
    ];
  });
}

export async function updateSection(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  sectionId: string,
  request: UpdateSectionRequest,
  now: number = Date.now(),
): Promise<void> {
  const { version } = request;
  const next = valid(request);
  await change(deps, caller, async (repo, live) => {
    const stored = await openSection(repo, sectionId, version);
    const fields = (['name', 'gender', 'groupLink'] as const).filter(
      (field) => stored[field] !== next[field],
    );
    if (fields.length === 0) return null;
    const free = repo.nameFree(next.name, sectionId);
    if (!(await repo.holds(free))) throw new AppError(409, 'name_taken');
    const onlyIf = repo.all([repo.activeAtVersion(sectionId, version), free, live]);
    return [
      auditEntry(
        scope,
        {
          action: 'section.updated',
          actorId: caller.personId,
          subjectId: sectionId,
          occurredAt: now,
          details: { fields },
        },
        { subject: repo.sectionWhile(sectionId, onlyIf) },
      ),
      repo.update(sectionId, next, now),
    ];
  });
}

/**
 * Archives a section that no student is in: today's meetings stay, its schedule and its planned extra sessions end with the day, and its teachers' access ends
 * at once, each with an entry of its own, so a restore can repeat it (T2.0b).
 */
export async function archiveSection(
  deps: Deps,
  use: SectionUse,
  effect: ScheduleEffect,
  scope: Scope,
  caller: Principal,
  sectionId: string,
  version: number,
  now: number = Date.now(),
): Promise<void> {
  const today = centerDate(now);
  await change(deps, caller, async (repo, live) => {
    // Assigning and removing a teacher change the version, so the batch acts on exactly these.
    const [, teachers] = await Promise.all([
      openSection(repo, sectionId, version),
      repo.teachersOf(sectionId),
    ]);
    const empty = use(deps).empty(sectionId);
    if (!(await repo.holds(empty))) throw new AppError(409, 'section_in_use');
    const about = { actorId: caller.personId, subjectId: sectionId, occurredAt: now } as const;
    return [
      auditEntry(
        scope,
        { ...about, action: 'section.archived', details: {} },
        {
          subject: repo.sectionWhile(
            sectionId,
            repo.all([repo.activeAtVersion(sectionId, version), empty, live]),
          ),
        },
      ),
      ...teachers.map(({ teacherId }) =>
        auditEntry(scope, { ...about, action: 'section.teacher_removed', details: { teacherId } }),
      ),
      ...repo.endSchedule(sectionId, today, addDays(today, 1)),
      ...effect(deps).ended(sectionId, addDays(today, 1)),
      repo.unassignAll(sectionId),
      repo.archive(sectionId, now),
    ];
  });
}
