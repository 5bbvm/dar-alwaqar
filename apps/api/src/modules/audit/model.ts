// The audit module's schemas (D-087): the registry of actions, each with the one subject type it is
// about and a strict schema for `details`. Details are built ONLY from the builders below, so a
// free-text field cannot be added by accident: IDs, enums, machine names, integers, booleans and
// timestamps only.
// A new action is registered by the ticket that adds its emitter.
import { ROLES } from '@dar-alwaqar/shared';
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

/** What an entry is about. Validated by zod, not by a CHECK, so a new type needs no table rebuild. */
export const SUBJECT_TYPES = ['person'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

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
