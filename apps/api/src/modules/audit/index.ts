// The audit module's public entry point (D-062, D-087). It has no routes: other modules add
// `auditEntry` statements to their own batches.
export {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditEntryInput,
} from './model.ts';
export {
  type AuditOptions,
  type AuditStatement,
  auditEntry,
  createAuditErasure,
  erasureParticipantNames,
  noRecentFailurePattern,
} from './service.ts';
