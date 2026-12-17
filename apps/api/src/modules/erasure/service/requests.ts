// What the account holder's requests do (T0.8d, D-107). Open: erase one person. Closed, after a
// restore: preview what the ledger would erase again, then do it. Every step can be repeated, so a
// run that is killed anywhere is finished by a later one.
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import { activeAdminRemains, listActiveAdminIds } from '../../accounts/index.ts';
import {
  type ErasureMode,
  type ErasureService,
  getPersonStatuses,
  isErasureAbort,
  listTombstones,
} from '../../people/index.ts';
import {
  type Counts,
  type ErasedAs,
  type ErasureRequestRow,
  MAX_ERASURES_PER_DAY,
  type Outcome,
  STALE_MS,
} from '../model.ts';
import type { ErasureRequestRepository } from '../repository.ts';
import { type Comparison, compareLedger, writeToLedger } from './ledger.ts';

export interface RequestContext {
  readonly deps: Pick<AppDeps, 'db' | 'config'>;
  readonly store: ObjectStore;
  readonly erasure: ErasureService;
  readonly repo: ErasureRequestRepository;
  readonly perRun: number;
}

/** How a request ended, or `continue`: the next run goes on with it. */
export type Result = { readonly state: 'done' | 'refused'; readonly outcome: Outcome } | 'continue';

type Request<K extends ErasureRequestRow['kind']> = Extract<ErasureRequestRow, { kind: K }>;

const done = (outcome: Outcome): Result => ({ state: 'done', outcome });
const refused = (outcome: Outcome): Result => ({ state: 'refused', outcome });

const ERASED_AS: Readonly<Record<ErasureMode, ErasedAs>> = {
  anonymise: 'anonymised',
  hard_delete: 'deleted',
};
const MODE: Readonly<Record<ErasedAs, ErasureMode>> = {
  anonymised: 'anonymise',
  deleted: 'hard_delete',
};

type ErasedOne =
  | 'erased'
  | 'already_erased'
  | 'unknown_person'
  | 'erased_otherwise'
  | 'no_admin_left';

/**
 * Erases one person. Unless the operator allowed it, the erasure's own batch requires that an active
 * admin remains, so two runs can never remove the last two. After a failure the person's status
 * decides: someone who is erased by now was erased by an earlier or a parallel run.
 */
async function eraseOne(
  context: RequestContext,
  scope: RequestScope,
  personId: string,
  mode: ErasureMode,
  allowNoAdmin: boolean,
): Promise<ErasedOne> {
  try {
    await context.erasure.erasePerson(scope, {
      personId,
      mode,
      actorId: null,
      ...(allowNoAdmin ? {} : { onlyIf: activeAdminRemains(context.deps) }),
    });
    return 'erased';
  } catch (error) {
    const status = (await getPersonStatuses(context.deps, [personId])).get(personId);
    if (status === undefined) return 'unknown_person';
    if (status === ERASED_AS[mode]) return 'already_erased';
    if (status !== 'active') return 'erased_otherwise';
    if (!allowNoAdmin && isErasureAbort(error)) return 'no_admin_left';
    throw error;
  }
}

/** Whether work that began has made no progress for an hour. A restore can bring such a row back. */
const isStale = (request: ErasureRequestRow, now: number): boolean =>
  request.progressAt !== null && request.progressAt <= now - STALE_MS;

export async function runErase(
  context: RequestContext,
  scope: RequestScope,
  request: Request<'erase'>,
  now: number,
): Promise<Result> {
  const { deps, repo, store } = context;
  const { id, personId, mode, allowNoAdmin } = request;
  if (deps.config.serviceMode === 'closed') {
    // Nothing is written to the ledger while closed. One that began waits: the person may be erased.
    return request.startedAt === null ? refused('service_closed') : 'continue';
  }
  // The person first: an earlier run may have erased them and been stopped before the ledger.
  const status = (await getPersonStatuses(deps, [personId])).get(personId);
  if (status !== ERASED_AS[mode]) {
    if (isStale(request, now)) return refused('expired');
    if (request.startedAt === null && !(await repo.takePlace(id, now, MAX_ERASURES_PER_DAY))) {
      return refused('daily_limit');
    }
    const outcome = await eraseOne(context, scope, personId, mode, allowNoAdmin);
    if (outcome !== 'erased' && outcome !== 'already_erased') return refused(outcome);
  }
  // "Done" means "in the ledger" too: if this fails, a later run repeats it.
  const tombstones = await listTombstones(deps);
  await writeToLedger(
    store,
    tombstones.filter((tombstone) => tombstone.personId === personId),
  );
  return done(status === ERASED_AS[mode] ? 'already_erased' : 'erased');
}

async function countsOf(context: RequestContext, comparison: Comparison): Promise<Counts> {
  const revived = new Set(comparison.revived.map(({ personId }) => personId));
  const admins = await listActiveAdminIds(context.deps);
  return {
    entries: comparison.entries,
    toErase: revived.size,
    missing: comparison.missing.length,
    unknown: comparison.unknown,
    weaker: comparison.weaker,
    noAdminLeft: admins.every((id) => revived.has(id)),
  };
}

/** Changes no person and nothing in the ledger. Cancels every other request first. */
export async function runPreview(
  context: RequestContext,
  request: Request<'preview'>,
  now: number,
): Promise<Result> {
  if (context.deps.config.serviceMode === 'open') return refused('service_open');
  await context.repo.cancelOthers(request.id, now);
  const counts = await countsOf(context, await compareLedger(context.deps, context.store));
  await context.repo.recordCounts(request.id, counts);
  return done('previewed');
}

/**
 * What the operator did not confirm, or null. Checked in every run: a run that continues may only
 * have fewer people left, and a ledger that lost entries meanwhile stops it.
 */
function unconfirmed(request: Request<'reconcile'>, counts: Counts): Outcome | null {
  const expected = request.expectedCount;
  const matches =
    request.startedAt === null ? counts.toErase === expected : counts.toErase <= expected;
  if (!matches) return 'count_changed';
  if (counts.entries === 0 && !request.allowEmptyLedger) return 'ledger_empty';
  if (counts.missing > 0 && !request.allowMissing) return 'missing_from_ledger';
  if (counts.noAdminLeft && !request.allowNoAdmin) return 'no_admin_left';
  return null;
}

export async function runReconcile(
  context: RequestContext,
  scope: RequestScope,
  request: Request<'reconcile'>,
  now: number,
): Promise<Result> {
  const { deps, store, repo } = context;
  if (deps.config.serviceMode === 'open') return refused('service_open');
  if (isStale(request, now)) return refused('expired');
  const before = await compareLedger(deps, store);
  const counts = await countsOf(context, before);
  if (request.startedAt === null) await repo.recordCounts(request.id, counts);
  const problem = unconfirmed(request, counts);
  if (problem !== null) return refused(problem);
  if (request.startedAt === null && !(await repo.start(request.id, now))) return 'continue';
  for (const { personId, erasedAs } of before.revived.slice(0, context.perRun)) {
    // A newer preview stops this one between two people.
    if (!(await repo.holds(request.id, now))) return 'continue';
    const outcome = await eraseOne(context, scope, personId, MODE[erasedAs], request.allowNoAdmin);
    if (outcome === 'no_admin_left') return refused(outcome);
    if (outcome === 'erased') await repo.addErased(request.id, now);
  }
  if (before.revived.length > context.perRun) return 'continue';
  await writeToLedger(store, before.missing);
  // Finished only when a fresh comparison finds no difference.
  const after = await compareLedger(deps, store);
  return after.revived.length === 0 && after.missing.length === 0 ? done('reconciled') : 'continue';
}
