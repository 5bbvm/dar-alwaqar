// The notifications module's public entry point (D-062, T3.1): the parents' inbox. It is above enrollment and the
// calendar, which it reads, and below attendance and the evaluation, which put its statements into their batches.
export type { NoticeKind } from './model.ts';
export { notificationsModule } from './routes.ts';
export {
  announceEvaluation,
  announceStatuses,
  justTold,
  withdrawEvaluation,
} from './service/announce.ts';
export { createNotificationsCleanup } from './service/cleanup.ts';
export { createNotificationsErasure } from './service/erasure.ts';
