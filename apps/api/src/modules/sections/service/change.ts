// How a section is changed (T1.2, D-120): what the admin saw is checked first, and again inside the batch.
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { liveAdmin } from '../../accounts/index.ts';
import type { DatedSlot, VoidedSession } from '../model.ts';
import {
  type BatchStatement,
  createSectionsRepository,
  type Section,
  type SectionsRepository,
} from '../repository.ts';

export type Deps = Pick<AppDeps, 'db'>;
export type Scope = Pick<RequestScope, 'trace'>;

/**
 * Whether something above this module still needs a section (T1.4): students are in it. Answers with a
 * condition, true while nothing does, because it has to hold in the batch that archives it.
 */
export type SectionUse = (deps: Deps) => {
  readonly empty: (sectionId: string) => BatchStatement;
};

/**
 * What a new schedule does to the sessions the calendar above this module already knows (T2.1). Every change
 * of one, but for a submission (D-134), moves the section's version, so the answer still holds in the batch.
 */
export type ScheduleEffect = (deps: Deps) => {
  readonly of: (
    sectionId: string,
    schedule: {
      /** The first day whose slots may differ. */
      readonly from: string;
      /** Every slot of the section, as stored and as it will be. */
      readonly before: readonly DatedSlot[];
      readonly after: readonly DatedSlot[];
    },
  ) => Promise<{
    /** The new slots meet an extra session. */
    readonly overlapsExtra: boolean;
    readonly voided: readonly VoidedSession[];
    /** For the batch: removes what means nothing under the new slots. */
    readonly statements: readonly BatchStatement[];
  }>;
  /** For the batch that archives a section: nothing is planned from this day on. */
  readonly ended: (sectionId: string, from: string) => readonly BatchStatement[];
};

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** Builds the batch from the conditions its audit entry must carry. Null: there is nothing to change. */
type Plan = (
  repo: SectionsRepository,
  live: BatchStatement,
) => Promise<readonly BatchStatement[] | null>;

/** `plan` reads the state and throws a refusal, or returns the batch; an aborted batch means it moved. */
export async function change(deps: Deps, caller: Principal, plan: Plan): Promise<void> {
  const repo = createSectionsRepository(deps.db);
  const live = liveAdmin(deps, caller);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan(repo, live);
    if (statements === null || (await repo.commit(statements))) return;
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}

/** The section, still active, and at the version the admin saw if they named one. */
export async function openSection(
  repo: SectionsRepository,
  sectionId: string,
  version?: number,
): Promise<Section> {
  const section = await repo.find(sectionId);
  if (section === null) throw new AppError(404, 'not_found');
  if (section.status !== 'active' || (version !== undefined && section.version !== version)) {
    throw new AppError(409, 'stale_version');
  }
  return section;
}
