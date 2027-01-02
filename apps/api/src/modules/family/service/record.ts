// A child's record (T3.3). The link to the parent is a condition inside every query for the child's data, so a parent
// who is unlinked between two of them gets nothing more.
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { historyOf, type Place } from '../../attendance/index.ts';
import { childrenOf, isChildOf } from '../../enrollment/index.ts';
import { evaluationsFor } from '../../evaluation/index.ts';
import { getNamesAndGenders } from '../../people/index.ts';
import { sectionNames } from '../../sections/index.ts';
import { type ChildRecord, cursorOf, RECORD_PAGE_SIZE, type RecordEntry } from '../model.ts';

export type Deps = Pick<AppDeps, 'db' | 'config'>;
export type Scope = Pick<RequestScope, 'logger'>;

/** One page, for a child of this parent; for anyone else, nothing. */
export async function pageOf(
  deps: Deps,
  scope: Scope,
  parentId: string,
  studentId: string,
  names: ReadonlyMap<string, string>,
  before: Place | null,
  size: number,
): Promise<{ readonly sessions: RecordEntry[]; readonly next: string | null }> {
  const linked = isChildOf(deps, studentId, parentId);
  const rows = await historyOf(deps, studentId, linked, before, size + 1);
  const page = rows.slice(0, size);
  const evaluations = await evaluationsFor(
    deps,
    scope,
    studentId,
    page.map(({ sessionId }) => sessionId),
    linked,
  );
  const last = page.at(-1);
  return {
    sessions: page.map(({ sectionId, ...session }) => ({
      ...session,
      sectionName: names.get(sectionId) ?? '',
      evaluation: evaluations.get(session.sessionId) ?? null,
    })),
    next: rows.length > size && last !== undefined ? cursorOf(last) : null,
  };
}

/** The same 404 for a child of someone else, an erased one and an ID that nobody has. */
export async function readRecord(
  deps: Deps,
  scope: Scope,
  parentId: string,
  studentId: string,
  before: Place | null,
): Promise<ChildRecord> {
  const [children, people, names] = await Promise.all([
    childrenOf(deps, parentId),
    getNamesAndGenders(deps, [studentId]),
    sectionNames(deps),
  ]);
  if (!children.includes(studentId) || people.length === 0) throw new AppError(404, 'not_found');
  return pageOf(deps, scope, parentId, studentId, names, before, RECORD_PAGE_SIZE);
}
