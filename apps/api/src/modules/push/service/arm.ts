// What a change of a status or an evaluation puts into its own batch, after its notices (T3.2, D-143): a push to
// every phone of everyone who was told. Present makes no push, and neither does anything more than 48 hours after
// the class: an admin who completes old days alarms nobody.
import type { AppDeps } from '../../../platform/http/types.ts';
import { justTold } from '../../notifications/index.ts';
import { type BatchStatement, createPushRepository } from '../repository.ts';

/** `quietFrom`: the moment from which the class is too old for a push. */
export const armPush = (
  deps: Pick<AppDeps, 'db'>,
  sessionId: string,
  quietFrom: number,
  now: number,
): BatchStatement[] =>
  now >= quietFrom ? [] : [createPushRepository(deps.db).arm(justTold(deps, sessionId, now))];
