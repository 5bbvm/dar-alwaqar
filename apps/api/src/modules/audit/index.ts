// The audit module's public entry point (D-062, D-087). Other modules add `auditEntry` statements to
// their own batches; its own routes are the admins' security notices (T0.5b).
export {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditEntryInput,
} from './model.ts';
export { auditModule } from './routes.ts';
export {
  type AuditOptions,
  type AuditStatement,
  auditEntry,
  createAuditErasure,
  erasureParticipantNames,
  noRecentFailurePattern,
  noticeMarkAtActivation,
} from './service.ts';
