// The audit module's schemas (D-087): the registry of actions, each with the one subject type it is
// about and a strict schema for `details`. Details are built ONLY from the builders below, so a
// free-text field cannot be added by accident: IDs, enums, machine names, integers, booleans,
// timestamps and calendar days only.
// A new action is registered by the ticket that adds its emitter.
import { isCalendarDate, ROLES } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

/** Every schema the builders produce, so a test can prove a registered schema uses nothing else. */
const BUILT = new WeakSet<object>();

function built<T extends z.ZodType>(schema: T): T {
  BUILT.add(schema);
  return schema;
}

/** A 128-bit lowercase-hex ID (a person, a session key prefix, a request). */
export const ID_PATTERN = /^[0-9a-f]{32}$/;

/** A machine name (an erasure participant): lowercase letters, digits and hyphens, never free text. */
export const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The builders (D-087; `sha256` is D-108's). There is deliberately no free-text builder (D-087). */
export const detail = {
  /** A list of machine names: a closed character set (NAME_PATTERN), not a closed list. */
  nameList: () => built(z.array(z.string().regex(NAME_PATTERN)).max(16)),
  id: () => built(z.string().regex(ID_PATTERN)),
  enum: <const V extends readonly [string, ...string[]]>(values: V) => built(z.enum(values)),
  /** A list of values from a closed set. */
  enumList: <const V extends readonly [string, ...string[]]>(values: V) =>
    built(z.array(z.enum(values)).max(16)),
  int: () => built(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
  bool: () => built(z.boolean()),
  /** A SHA-256, in lowercase hex. */
  sha256: () => built(z.string().regex(/^[0-9a-f]{64}$/)),
  /** A day at the center, `YYYY-MM-DD` (D-129): a closed format, never free text. */
  day: () => built(z.string().refine(isCalendarDate)),
  /** An epoch-millisecond timestamp. */
  time: () => built(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
} as const;

/** The details of one action: a strict object, so an unknown key is rejected, never stored. */
export function details<const S extends z.ZodRawShape>(shape: S) {
  return z.strictObject(shape);
}

/**
 * Whether a schema is a legal `details` schema: a strict object whose every field came from a builder.
 * The audit tests run this over the registry; it also rejects, for example, a plain `z.string()`.
 */
export function isStructuredDetails(schema: z.ZodType): boolean {
  if (!(schema instanceof z.ZodObject)) return false;
  if (schema._zod.def.catchall?._zod.def.type !== 'never') return false;
  return Object.values(schema.shape).every((field) => BUILT.has(field));
}

/**
 * What an entry is about. Validated by zod, not by a CHECK, so a new type needs no table rebuild.
 * `component` is a part of the system itself (T0.8e, D-109, maintainer's answer 13); `settings` is
 * the center's settings (T1.1); `section` is a section (T1.2) and `closure` a closure (T2.1), by its own ID.
 */
export const SUBJECT_TYPES = ['person', 'component', 'settings', 'section', 'closure'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

/**
 * The system's own components, as audit subjects (D-109). Each ID is the first 128 bits of the SHA-256
 * of `component:<name>` (a test recomputes them), so it can never be a person's random ID by design.
 */
export const COMPONENT_IDS = {
  /** The server's errors: the API's requests and the jobs. */
  server: '380591e79523ba669ab4858704f55e4b',
  backup: '05d9a5a7a32a3f4ffc0160b7922be0fb',
  'audit-digest': '2c16793d3c54ce3178cf333eac94bde3',
  'erasure-ledger': '8cb5735858d8c3caa73575ced7c9757b',
  /** The alerting itself. */
  alerting: 'bb64560761478dc8399ac2e6bb85aed3',
} as const;
export type Component = keyof typeof COMPONENT_IDS;

/** The center's settings as an audit subject (T1.1): the same construction, over `settings:center`. */
export const SETTINGS_SUBJECT_ID = '4a330e8c2000308716ab649c423b9596';

/**
 * The failures that raise a notice on their first occurrence, at most once a day each (D-109,
 * maintainer's answer 11). Each kind is about its own component, so one never hides another.
 */
export const ALERT_KINDS = {
  /** The nightly export failed three times, or there is no backup for 36 hours (D-130). */
  backup_missing: 'backup',
  /** The audit log's digest chain does not verify, or no digest was written. */
  audit_digest: 'audit-digest',
  /** Someone the erasure ledger says was erased is active again (a forgotten reconciliation). */
  erasure_ledger: 'erasure-ledger',
  /** The error counts could not be read, so a burst of errors would go unseen. */
  alerting: 'alerting',
} as const satisfies Record<string, Component>;
export type AlertKind = keyof typeof ALERT_KINDS;

/** A system notice is repeated at most once in this long, per component (D-109). */
export const SYSTEM_NOTICE_DEDUP_MS = 24 * 60 * 60 * 1000;

/**
 * `person.anonymised` and `person.deleted` record the participants that ran, by machine name. Names
 * are checked by character set, not against a list, so a new module adds a participant without
 * editing the audit module (CLAUDE.md extensibility; T2, flagged).
 */
const erasureDetails = details({ participants: detail.nameList() });

/**
 * The actions this ticket registers: only those with an emitter (T2, flagged). Login, logout,
 * re-authentication and failed logins are typed logs, not audit entries, so spraying cannot grow
 * the table. Each further action is registered by the ticket that adds its emitter.
 */
export const AUDIT_ACTIONS = {
  'account.created': {
    notice: false,
    subjectType: 'person',
    details: details({
      roles: detail.enumList(ROLES),
      mustChangePassword: detail.bool(),
    }),
  },
  /**
   * Managing people and accounts (T1.3a). An admin's own name and roles have their own actions, which
   * every admin is shown; after a restore both kinds are read (T2.0b), so the role is recorded.
   */
  'person.updated': {
    notice: false,
    subjectType: 'person',
    details: details({ fields: detail.enumList(['fullName', 'gender']) }),
  },
  'student.created': { notice: false, subjectType: 'person', details: details({}) },
  /** The student is the subject; both IDs, so an unlinking can be repeated after a restore (T2.0b). */
  'guardian.linked': {
    notice: false,
    subjectType: 'person',
    details: details({ guardianId: detail.id() }),
  },
  'guardian.unlinked': {
    notice: false,
    subjectType: 'person',
    details: details({ guardianId: detail.id() }),
  },
  /** A student's section (T1.4): the IDs, as above, and the day, so a restore can be put right (D-129). */
  'enrollment.started': {
    notice: false,
    subjectType: 'person',
    details: details({ sectionId: detail.id(), startsOn: detail.day() }),
  },
  'enrollment.transferred': {
    notice: false,
    subjectType: 'person',
    details: details({
      fromSectionId: detail.id(),
      sectionId: detail.id(),
      startsOn: detail.day(),
    }),
  },
  'enrollment.ended': {
    notice: false,
    subjectType: 'person',
    details: details({ sectionId: detail.id(), endsOn: detail.day() }),
  },
  /** The sections (T1.2). A teacher's entries hold both IDs, for the same reason. */
  'section.created': { notice: false, subjectType: 'section', details: details({}) },
  'section.updated': {
    notice: false,
    subjectType: 'section',
    details: details({ fields: detail.enumList(['name', 'gender', 'groupLink']) }),
  },
  'section.schedule_changed': { notice: false, subjectType: 'section', details: details({}) },
  'section.teacher_assigned': {
    notice: false,
    subjectType: 'section',
    details: details({ teacherId: detail.id() }),
  },
  'section.teacher_removed': {
    notice: false,
    subjectType: 'section',
    details: details({ teacherId: detail.id() }),
  },
  'section.archived': { notice: false, subjectType: 'section', details: details({}) },
  /** The calendar (T2.1). The days, so a restore can be put right; a closure's label is not copied. */
  'closure.created': {
    notice: false,
    subjectType: 'closure',
    details: details({ startsOn: detail.day(), endsOn: detail.day() }),
  },
  'closure.removed': {
    notice: false,
    subjectType: 'closure',
    details: details({ startsOn: detail.day(), endsOn: detail.day() }),
  },
  'class_session.added': {
    notice: false,
    subjectType: 'section',
    details: details({ heldOn: detail.day(), startsMinute: detail.int() }),
  },
  'class_session.cancelled': {
    notice: false,
    subjectType: 'section',
    details: details({ heldOn: detail.day(), startsMinute: detail.int() }),
  },
  'class_session.restored': {
    notice: false,
    subjectType: 'section',
    details: details({ heldOn: detail.day(), startsMinute: detail.int() }),
  },
  /** A session's attendance (T2.2): who sent it, and for which session. Who was there is not copied. */
  'attendance.submitted': {
    notice: false,
    subjectType: 'section',
    details: details({ heldOn: detail.day(), startsMinute: detail.int() }),
  },
  /**
   * One student's status (T2.3): about the student, so it also says whom a restore gave an old status. `none`
   * when an admin added the status of someone who was enrolled late.
   */
  'attendance.corrected': {
    notice: false,
    subjectType: 'person',
    details: details({
      sectionId: detail.id(),
      heldOn: detail.day(),
      startsMinute: detail.int(),
      from: detail.enum(['none', 'present', 'late', 'absent', 'excused']),
      to: detail.enum(['present', 'late', 'absent', 'excused']),
    }),
  },
  /** An evaluation (T2.4): who wrote it, about whom and for which session. Never a grade or a text. */
  'evaluation.saved': {
    notice: false,
    subjectType: 'person',
    details: details({
      sectionId: detail.id(),
      heldOn: detail.day(),
      startsMinute: detail.int(),
    }),
  },
  'evaluation.corrected': {
    notice: false,
    subjectType: 'person',
    details: details({
      sectionId: detail.id(),
      heldOn: detail.day(),
      startsMinute: detail.int(),
      fields: detail.enumList(['memorization', 'tajweed', 'behavior', 'note']),
    }),
  },
  /** It went when its student was marked absent after all. */
  'evaluation.removed': {
    notice: false,
    subjectType: 'person',
    details: details({
      sectionId: detail.id(),
      heldOn: detail.day(),
      startsMinute: detail.int(),
    }),
  },
  /** The next assignment (T2.4), the first one too. */
  'assignment.replaced': {
    notice: false,
    subjectType: 'person',
    details: details({ sectionId: detail.id() }),
  },
  'account.password_reset': { notice: false, subjectType: 'person', details: details({}) },
  'account.disabled': { notice: false, subjectType: 'person', details: details({}) },
  'account.enabled': { notice: false, subjectType: 'person', details: details({}) },
  'account.role_granted': {
    notice: false,
    subjectType: 'person',
    details: details({ role: detail.enum(ROLES) }),
  },
  'account.role_revoked': {
    notice: false,
    subjectType: 'person',
    details: details({ role: detail.enum(ROLES) }),
  },
  /** The admins themselves (T1.3c, D-127): each one is a notice to every admin. */
  'admin.added': {
    notice: true,
    subjectType: 'person',
    details: details({ person: detail.enum(['new', 'existing']) }),
  },
  /** A new slip and a new enrolment code, for an admin who never finished enrolling. */
  'admin.reissued': { notice: true, subjectType: 'person', details: details({}) },
  'admin.removed': { notice: true, subjectType: 'person', details: details({}) },
  'admin.disabled': { notice: true, subjectType: 'person', details: details({}) },
  'admin.enabled': { notice: true, subjectType: 'person', details: details({}) },
  'admin.renamed': { notice: true, subjectType: 'person', details: details({}) },
  'admin.roles_changed': {
    notice: true,
    subjectType: 'person',
    details: details({ change: detail.enum(['granted', 'revoked']), role: detail.enum(ROLES) }),
  },
  'account.password_changed': {
    notice: false,
    subjectType: 'person',
    details: details({ wasForced: detail.bool() }),
  },
  'account.failure_pattern': {
    notice: true,
    subjectType: 'person',
    details: details({ windowFailures: detail.int(), windowStartedAt: detail.time() }),
  },
  'session.role_switched': {
    notice: false,
    subjectType: 'person',
    details: details({ from: detail.enum(ROLES), to: detail.enum(ROLES) }),
  },
  'person.anonymised': { subjectType: 'person', notice: false, details: erasureDetails },
  // Admin MFA (T0.5b, D-091). A TOTP login is the one login outcome recorded here (D-091 amends
  // D-087): actor and subject are the admin, and every admin sees it in the notices.
  'mfa.login_totp': { subjectType: 'person', notice: true, details: details({}) },
  /** Another admin reset this admin's MFA and was shown a one-time enrolment code (D-039.4). */
  'mfa.reset_by_peer': { subjectType: 'person', notice: true, details: details({}) },
  /**
   * The account holder reset this admin's password and MFA with the maintenance command, after
   * checking their identity face to face (D-039.3, D-097). Actor NULL; written by the script, whose
   * test parses the stored row with this schema.
   */
  'mfa.break_glass': {
    subjectType: 'person',
    notice: true,
    details: details({ origin: detail.enum(['maintenance']) }),
  },
  /**
   * The sign-in reset after a restore removed this admin's second factors and ended their sessions
   * (D-110, maintainer's answer F). Actor NULL; written by the reviewed data fix
   * `data-fixes/closed/0001_signin_reset_after_restore.sql`, whose test parses the stored row with this schema.
   */
  'mfa.cleared_after_restore': {
    subjectType: 'person',
    notice: true,
    details: details({ origin: detail.enum(['data-fix']) }),
  },
  'mfa.enrolled': {
    notice: true,
    subjectType: 'person',
    details: details({ passkeys: detail.int(), totp: detail.bool() }),
  },
  /** A recovery code, or the enrolment code a peer reset issued, opened an enrolment. */
  'mfa.recovery_used': {
    notice: true,
    subjectType: 'person',
    details: details({ kind: detail.enum(['recovery', 'enrolment']), remaining: detail.int() }),
  },
  'mfa.failure_pattern': {
    notice: true,
    subjectType: 'person',
    details: details({
      factor: detail.enum(['totp', 'code']),
      windowFailures: detail.int(),
      windowStartedAt: detail.time(),
    }),
  },
  /** An admin started the download of a backup (D-108): about the admin themself. */
  'backup.downloaded': {
    subjectType: 'person',
    notice: true,
    details: details({ takenAt: detail.time(), bytes: detail.int(), sha256: detail.sha256() }),
  },
  'person.deleted': { subjectType: 'person', notice: false, details: erasureDetails },
  /** An admin changed the center's phone or group link (T1.1): which of them, never the value. */
  'settings.updated': {
    subjectType: 'settings',
    notice: true,
    details: details({ fields: detail.enumList(['contactPhone', 'groupLink']) }),
  },
  /**
   * Ten or more server errors in an hour (D-106 answer 5, D-109): about the `api` component, by the
   * system (actor null). The web app's errors are only a count in the details (answer 12).
   */
  'service.errors': {
    subjectType: 'component',
    notice: true,
    details: details({
      errors: detail.int(),
      appErrors: detail.int(),
      windowMinutes: detail.int(),
    }),
  },
  /** A failure that matters at its first occurrence (D-109, answer 11): about its own component. */
  'service.alert': {
    subjectType: 'component',
    notice: true,
    details: details({
      kind: detail.enum(
        Object.keys(ALERT_KINDS) as [keyof typeof ALERT_KINDS, ...(keyof typeof ALERT_KINDS)[]],
      ),
    }),
  },
} as const satisfies Record<
  string,
  {
    readonly subjectType: SubjectType;
    /** Shown to every admin in the security notices (T0.5b, design §3.8). */
    readonly notice: boolean;
    readonly details: z.ZodType;
  }
>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

type NoticeAction = {
  [A in AuditAction]: (typeof AUDIT_ACTIONS)[A]['notice'] extends true ? A : never;
}[AuditAction];

/** The actions every admin sees in the notices, derived from the registry. */
export const NOTICE_ACTIONS = (Object.keys(AUDIT_ACTIONS) as AuditAction[]).filter(
  (action): action is NoticeAction => AUDIT_ACTIONS[action].notice,
);

/** At most this many notices per read, and per "seen" step (plan B5). */
export const NOTICE_PAGE_SIZE = 50;

const noticeOf = <A extends NoticeAction>(action: A) =>
  z.object({
    id: z.number().int().positive(),
    action: z.literal(action),
    occurredAt: z.number().int(),
    /** The person who did it; null for the system or maintenance. IDs only: names come elsewhere. */
    actorId: z.string().nullable(),
    subjectId: z.string(),
    details: AUDIT_ACTIONS[action].details,
  });

const [firstNotice, ...otherNotices] = NOTICE_ACTIONS.map(noticeOf);
if (firstNotice === undefined) throw new Error('No notice action is registered.');

/** One security notice, typed per action. */
export const NoticeSchema = z
  .discriminatedUnion('action', [firstNotice, ...otherNotices])
  .openapi('SecurityNotice');

/**
 * A stored notice whose details no longer match its action's schema (a later change to the schema):
 * served with its IDs and no details rather than hidden, so one row never empties the page.
 */
export const UnreadableNoticeSchema = z
  .object({
    id: z.number().int().positive(),
    action: z.enum(NOTICE_ACTIONS as [NoticeAction, ...NoticeAction[]]),
    occurredAt: z.number().int(),
    actorId: z.string().nullable(),
    subjectId: z.string(),
    details: z.null(),
  })
  .openapi('UnreadableSecurityNotice');

export const NoticePageSchema = z
  .object({
    /** Oldest first, starting after the caller's mark. */
    notices: z.array(z.union([NoticeSchema, UnreadableNoticeSchema])).max(NOTICE_PAGE_SIZE),
    /** More unseen notices follow this page. */
    more: z.boolean(),
  })
  .openapi('SecurityNoticePage');

export const NoticesSeenRequestSchema = z
  .object({ upToId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
  .openapi('SecurityNoticesSeenRequest');

export const NoticesSeenSchema = z
  .object({ seenUpTo: z.number().int().min(0) })
  .openapi('SecurityNoticesSeen');

/** An entry as a caller supplies it: the details are typed per action. */
export type AuditEntryInput = {
  [A in AuditAction]: {
    readonly action: A;
    /** The person who did it; null for the system and for maintenance. */
    readonly actorId: string | null;
    readonly subjectId: string;
    readonly occurredAt: number;
    readonly details: z.input<(typeof AUDIT_ACTIONS)[A]['details']>;
  };
}[AuditAction];

/** How long a failure-pattern entry suppresses the next one for the same person (D-075 window). */
export const FAILURE_PATTERN_DEDUP_MS = 24 * 60 * 60 * 1000;
