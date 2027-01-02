// What the modules above put into their own batches (T3.1, D-139): the notices commit with the change, or neither
// does. They are written for the parents linked at that moment whose account is active.
import type { AppDeps } from '../../../platform/http/types.ts';
import { accountsAbleTo } from '../../accounts/index.ts';
import { currentLinks } from '../../enrollment/index.ts';
import { type BatchStatement, createNotificationsRepository, type News } from '../repository.ts';

type Deps = Pick<AppDeps, 'db'>;

/** Time to finish an evaluation, counted from its first save, so that saving again never postpones it. */
export const EVALUATION_DELAY_MS = 10 * 60_000;

const readers = (deps: Deps) => ({
  links: currentLinks(deps),
  parents: accountsAbleTo(deps, 'parent'),
});

/** The statuses of a session, or a correction: in the inbox at once. */
export const announceStatuses = (
  deps: Deps,
  sessionId: string,
  news: readonly News[],
  now: number,
): BatchStatement =>
  createNotificationsRepository(deps.db).announce(sessionId, news, readers(deps), now, now);

/** An evaluation that was written or changed: one notice for everything saved until it is due. */
export const announceEvaluation = (
  deps: Deps,
  sessionId: string,
  studentId: string,
  now: number,
): BatchStatement =>
  createNotificationsRepository(deps.db).announce(
    sessionId,
    [{ studentId, kind: 'evaluation' }],
    readers(deps),
    now,
    now + EVALUATION_DELAY_MS,
  );

/** The evaluation is removed, and with it every notice of it. */
export const withdrawEvaluation = (
  deps: Deps,
  sessionId: string,
  studentId: string,
): BatchStatement =>
  createNotificationsRepository(deps.db).withdraw(sessionId, { studentId, kind: 'evaluation' });

/** For the batch that announced it, after that statement: who was told, and from when (T3.2). */
export const justTold = (deps: Deps, sessionId: string, now: number): BatchStatement =>
  createNotificationsRepository(deps.db).justTold(sessionId, now);
