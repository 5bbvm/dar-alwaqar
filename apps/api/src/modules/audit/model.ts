// The audit module's schemas (D-087): the registry of actions, each with the one subject type it is
// about and a strict schema for `details`. Details are built ONLY from the six builders below, so a
// free-text field cannot be added by accident: IDs, enums, machine names, integers, booleans and
// timestamps only.
// A new action is registered by the ticket that adds its emitter.
import { ROLES } from '@dar-alwaqar/shared';
import { z } from 'zod';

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

/** The six builders. There is deliberately no free-text builder (D-087). */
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
    subjectType: 'person',
    details: details({
      roles: detail.enumList(ROLES),
      mustChangePassword: detail.bool(),
    }),
  },
  'account.password_changed': {
    subjectType: 'person',
    details: details({ wasForced: detail.bool() }),
  },
  'account.failure_pattern': {
    subjectType: 'person',
    details: details({ windowFailures: detail.int(), windowStartedAt: detail.time() }),
  },
  'session.role_switched': {
    subjectType: 'person',
    details: details({ from: detail.enum(ROLES), to: detail.enum(ROLES) }),
  },
  'person.anonymised': { subjectType: 'person', details: erasureDetails },
  // Admin MFA (T0.5b, D-091). A TOTP login is the one login outcome recorded here (D-091 amends
  // D-087): actor and subject are the admin, and every admin sees it in the notices.
  'mfa.login_totp': { subjectType: 'person', details: details({}) },
  'mfa.enrolled': {
    subjectType: 'person',
    details: details({ passkeys: detail.int(), totp: detail.bool() }),
  },
  /** A recovery code, or the enrolment code a peer reset issued, opened an enrolment. */
  'mfa.recovery_used': {
    subjectType: 'person',
    details: details({ kind: detail.enum(['recovery', 'enrolment']), remaining: detail.int() }),
  },
  'mfa.failure_pattern': {
    subjectType: 'person',
    details: details({
      factor: detail.enum(['totp', 'code']),
      windowFailures: detail.int(),
      windowStartedAt: detail.time(),
    }),
  },
  'person.deleted': { subjectType: 'person', details: erasureDetails },
} as const satisfies Record<
  string,
  { readonly subjectType: SubjectType; readonly details: z.ZodType }
>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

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
