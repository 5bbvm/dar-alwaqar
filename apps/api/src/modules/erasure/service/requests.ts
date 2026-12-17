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
  DAY_MS,
  type ErasedAs,
  type ErasureRequestRow,
  MAX_ERASURES_PER_DAY,
  type Outcome,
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

export async function runErase(
  context: RequestContext,
  scope: RequestScope,
  request: Request<'erase'>,
  now: number,
): Promise<Result> {
  if (context.deps.config.serviceMode === 'closed') return refused('service_closed');
  if ((await context.repo.erasedSince(now - DAY_MS)) >= MAX_ERASURES_PER_DAY) {
    return refused('daily_limit');
  }
  const { personId, mode, allowNoAdmin } = request;
  const outcome = await eraseOne(context, scope, personId, mode, allowNoAdmin);
  if (outcome !== 'erased' && outcome !== 'already_erased') return refused(outcome);
  // "Done" means "in the ledger" too: if this fails, a later run repeats it.
  const tombstones = await listTombstones(context.deps);
  await writeToLedger(
    context.store,
    tombstones.filter((tombstone) => tombstone.personId === personId),
  );
  return done(outcome);
}

async function countsOf(context: RequestContext, comparison: Comparison): Promise<Counts> {
  const revived = new Set(comparison.revived.map(({ personId }) => personId));
  const admins = await listActiveAdminIds(context.deps);
  return {
    entries: comparison.entries,
    toErase: revived.size,
    missing: comparison.missing.length,
    unknown: comparison.unknown,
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

/** What the operator did not confirm, or null. Checked once, before the first erasure. */
function unconfirmed(request: Request<'reconcile'>, counts: Counts): Outcome | null {
  if (counts.toErase !== request.expectedCount) return 'count_changed';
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
  const before = await compareLedger(deps, store);
  if (request.startedAt === null) {
    const counts = await countsOf(context, before);
    await repo.recordCounts(request.id, counts);
    const problem = unconfirmed(request, counts);
    if (problem !== null) return refused(problem);
    await repo.start(request.id, now);
  } else if (before.revived.length > request.expectedCount) {
    // A run that continues may only have fewer people left than the operator typed.
    return refused('count_changed');
  }
  for (const { personId, erasedAs } of before.revived.slice(0, context.perRun)) {
    const outcome = await eraseOne(context, scope, personId, MODE[erasedAs], request.allowNoAdmin);
    if (outcome === 'no_admin_left') return refused(outcome);
    if (outcome === 'erased') await repo.addErased(request.id, 1);
  }
  if (before.revived.length > context.perRun) return 'continue';
  await writeToLedger(store, before.missing);
  // Finished only when a fresh comparison finds no difference.
  const after = await compareLedger(deps, store);
  return after.revived.length === 0 && after.missing.length === 0 ? done('reconciled') : 'continue';
}
