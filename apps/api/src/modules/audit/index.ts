// The audit module's public entry point (D-062, D-087). Other modules add `auditEntry` statements to
// their own batches; its own routes are the admins' security notices (T0.5b).
export {
  type AlertKind,
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditEntryInput,
  COMPONENT_IDS,
  SETTINGS_SUBJECT_ID,
} from './model/actions.ts';
export { auditModule } from './routes.ts';
export { createDigestCheckJob } from './service/digest.ts';
export {
  type AuditOptions,
  type AuditStatement,
  adminSetupOpen,
  adminsWithOpenSetup,
  auditEntry,
  createAuditErasure,
  erasureParticipantNames,
  noRecentFailurePattern,
  noticeMarkAtActivation,
  type SystemNotice,
  systemNotice,
} from './service/notices.ts';
