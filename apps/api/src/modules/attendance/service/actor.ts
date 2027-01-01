// Who acts on a session, and what that allows (T2.3): a teacher in a section they are assigned to now, until 48
// hours after the class; an admin in every section, from its start on. Reading, submitting and correcting are
// the same for both otherwise.
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { liveAs } from '../../accounts/index.ts';
import {
  findSession,
  isOpenAt,
  type SessionInSection,
  type SessionKey,
  type SessionWindow,
} from '../../calendar/index.ts';
import { teachesSection } from '../../sections/index.ts';
import type { AttendanceRepository, BatchStatement } from '../repository.ts';

export type Deps = Pick<AppDeps, 'db'>;

export interface Actor {
  readonly caller: Principal;
  /** For every batch: signed in with this role, and the account active. */
  readonly live: BatchStatement;
  /** For every read and every batch: what gives access to the section. Null: the role is enough. */
  readonly access: BatchStatement | null;
  readonly inTime: (window: SessionWindow, now: number) => boolean;
  /** Sees who has no status in a submitted session, and may add it. */
  readonly completes: boolean;
}
/** Made per request and section. */
export type ActorIn = (deps: Deps, caller: Principal, sectionId: string) => Actor;

export const asTeacher: ActorIn = (deps, caller, sectionId) => ({
  caller,
  live: liveAs(deps, caller, 'teacher'),
  access: teachesSection(deps, sectionId, caller.personId),
  inTime: isOpenAt,
  completes: false,
});

export const asAdmin: ActorIn = (deps, caller) => ({
  caller,
  live: liveAs(deps, caller, 'admin'),
  access: null,
  inTime: ({ opensAt }, now) => opensAt <= now,
  completes: true,
});

/** The conditions of every batch: what was checked at the reading still holds. */
export const stillMay = ({ live, access }: Actor): BatchStatement[] =>
  access === null ? [live] : [access, live];

/** The same 404 for a session of another teacher's section and for one that does not exist. */
export async function sessionFor(
  deps: Deps,
  repo: AttendanceRepository,
  { access }: Actor,
  key: SessionKey,
): Promise<SessionInSection> {
  const [allowed, found] = await Promise.all([
    access === null ? true : repo.holds(access),
    findSession(deps, key),
  ]);
  if (!allowed || found === null) throw new AppError(404, 'not_found');
  return found;
}
