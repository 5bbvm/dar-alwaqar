// Structured logging (D-060). The only module allowed to write to the console. Events are a closed,
// typed set, and each event's fields are allowlisted at runtime too, so an object carrying extra data
// can never leak it into the logs. One JSON object per line, which Workers Logs indexes as fields.
import type { TraceContext } from '@dar-alwaqar/shared';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogEvent =
  | {
      readonly event: 'request_completed';
      readonly method: string;
      readonly route: string | null;
      readonly status: number;
      readonly durationMs: number;
      readonly ray: string | null;
    }
  | {
      readonly event: 'request_failed';
      readonly errorName: string;
      readonly frames: readonly string[];
    }
  | {
      readonly event: 'config_invalid';
      readonly issues: readonly { readonly path: string; readonly code: string }[];
    }
  // Authentication (T0.5a). Never a login code, a password or a token: the opaque person ID only.
  | { readonly event: 'auth.login_succeeded'; readonly personId: string }
  | { readonly event: 'auth.login_failed'; readonly reason: LoginFailureReason }
  | { readonly event: 'auth.failure_pattern'; readonly personId: string }
  // The failure-pattern audit entry could not be written; the 401 still goes out (D-075 note).
  | {
      readonly event: 'audit.write_failed';
      readonly action: 'account.failure_pattern' | 'mfa.failure_pattern';
      readonly personId: string;
    }
  // A stored notice no longer matches its action's details schema: it is served without details.
  | { readonly event: 'audit.notice_unreadable'; readonly auditId: number }
  | {
      readonly event: 'auth.session_rotated';
      readonly personId: string;
      readonly cause: SessionRotationCause;
    }
  | { readonly event: 'auth.logged_out'; readonly personId: string | null }
  // Admin MFA (T0.5b): the password was right and a second-factor step was opened (or refused).
  | {
      readonly event: 'auth.mfa_pending';
      readonly personId: string;
      readonly stage: 'verify' | 'enroll';
    }
  | { readonly event: 'auth.mfa_grant_missing'; readonly personId: string }
  // The second-factor step (T0.5b). Never a code, a secret, a challenge or credential bytes: the person
  // ID, the factor and a closed reason (with the verifier's closed code for a failed ceremony).
  | {
      readonly event: 'auth.mfa_succeeded';
      readonly personId: string;
      readonly factor: 'totp' | 'passkey';
    }
  | {
      readonly event: 'auth.mfa_failed';
      readonly personId: string | null;
      readonly reason: MfaFailureReason;
      readonly webauthn?: string;
    }
  | { readonly event: 'auth.mfa_failure_pattern'; readonly personId: string }
  | { readonly event: 'auth.passkey_counter_rollback'; readonly personId: string }
  | {
      readonly event: 'auth.mfa_recovery_used';
      readonly personId: string;
      readonly kind: 'recovery' | 'enrolment';
    }
  | {
      readonly event: 'auth.mfa_factor_staged';
      readonly personId: string;
      readonly factor: 'totp' | 'passkey';
    }
  | { readonly event: 'auth.mfa_enrolled'; readonly personId: string }
  // A stored secret or code names a key that is not in the keyring (D-107, docs/operations/mfa-keys.md).
  | {
      readonly event: 'auth.mfa_key_unknown';
      readonly ring: 'totp' | 'recovery';
      readonly keyId: string;
    }
  // A teacher's text that cannot be read (T2.4, docs/operations/notes-keys.md): its key is not in the ring, or the
  // row was altered. Never the text, and not whose it is.
  | {
      readonly event: 'notes.unreadable';
      readonly reason: 'key_unknown' | 'altered';
      readonly keyId: string;
    }
  // Old texts moved to the current key. `waiting` counts what an older key of the ring still seals.
  | {
      readonly event: 'notes.resealed';
      readonly moved: number;
      readonly waiting: number;
      readonly unreadable: number;
    }
  | {
      readonly event: 'auth.mfa_reset_by_peer';
      readonly actorId: string;
      readonly personId: string;
    }
  // Erasure (T0.6). The opaque person ID, the mode and a count: never a name, a code or any detail.
  | {
      readonly event: 'person.erased';
      readonly personId: string;
      readonly mode: 'anonymise' | 'hard_delete';
      readonly statements: number;
    }
  // Scheduled jobs (T0.8d). One line per job and run; a failure carries no error message.
  | { readonly event: 'job.completed'; readonly job: string; readonly durationMs: number }
  | { readonly event: 'job.unknown_schedule' }
  | { readonly event: 'job.skipped'; readonly job: string; readonly reason: 'closed' }
  | {
      readonly event: 'job.failed';
      readonly job: string;
      readonly errorName: string;
      readonly frames: readonly string[];
    }
  // The daily cleanup: `complete` is false when it stopped at its limit and rows may be left.
  | {
      readonly event: 'accounts.cleaned';
      readonly sessions: number;
      readonly throttleRows: number;
      readonly complete: boolean;
    }
  | {
      /** The daily cleanup of the inbox (T3.1): how many notices went. */
      readonly event: 'notifications.cleaned';
      readonly notices: number;
      readonly complete: boolean;
    }
  // The pushes of one run (T3.2): counts only, never an address. `refused`: a push service does not accept ours.
  | {
      readonly event: 'push.delivered';
      readonly sent: number;
      readonly gone: number;
      readonly failed: number;
    }
  | { readonly event: 'push.refused'; readonly statuses: readonly number[] }
  // The backups (D-108): sizes, counts, table names and the file's hash, never a value.
  | {
      readonly event: 'backup.written';
      readonly rows: number;
      readonly parts: number;
      readonly bytes: number;
      readonly sha256: string;
    }
  | {
      readonly event: 'backup.attempt_failed';
      readonly attempt: number;
      readonly errorName: string;
    }
  | { readonly event: 'backup.alert_failed'; readonly errorName: string }
  | { readonly event: 'backup.download_broken'; readonly errorName: string }
  | {
      readonly event: 'backup.incomplete';
      readonly unclassifiedTables: readonly string[];
      readonly changedTables: readonly string[];
      readonly unrestorableValues: number;
    }
  | { readonly event: 'backup.stale'; readonly ageMs: number | null }
  // Observability (T0.8e, D-109): the web app's reports hold closed lists and integers only.
  | {
      readonly event: 'browser.error';
      readonly kind: string;
      readonly name: string;
      readonly area: string;
      readonly release: string | null;
    }
  | {
      readonly event: 'browser.vitals';
      readonly area: string;
      readonly device: string;
      readonly lcpMs?: number | undefined;
      readonly inpMs?: number | undefined;
      readonly clsMilli?: number | undefined;
    }
  | { readonly event: 'errors.unreadable'; readonly reason: 'unset' | 'failed' }
  | { readonly event: 'errors.burst'; readonly server: number; readonly app: number }
  | {
      readonly event: 'audit.digest_written' | 'audit.digest_mismatch';
      readonly check: string;
      readonly rows: number;
      readonly lastId: number;
    }
  | { readonly event: 'audit.digest_alert'; readonly missing: boolean; readonly mismatch: boolean }
  // The erasure ledger (D-107): counts only, never whom.
  | {
      readonly event: 'erasure.ledger_difference' | 'erasure.ledger_compared';
      readonly revived: number;
      readonly missing: number;
      readonly unknown: number;
      readonly weaker: number;
    }
  | { readonly event: 'erasure.ledger_written'; readonly entries: number }
  | {
      readonly event: 'erasure.ledger_unwritten';
      readonly waiting: number;
      readonly oldestAgeMs: number;
    }
  // The account holder's erasure requests (D-107): the request's own ID, never the person's.
  | {
      readonly event: 'erasure.request_finished';
      readonly erasureRequest: string;
      readonly outcome: string;
    }
  | { readonly event: 'erasure.requests_not_migrated' }
  // The access taken away again after a restore (D-131): a count only.
  | { readonly event: 'restore.access_taken_away'; readonly changes: number };

/** Why a login did not succeed. The response to the client is the same for the credential reasons. */
export type LoginFailureReason =
  | 'malformed'
  | 'ip_limited'
  | 'throttled'
  | 'busy'
  | 'unknown_account'
  | 'bad_password'
  // The right password, but a temporary one that ran out (T1.3a).
  | 'expired';

/** Why a second-factor request did not succeed (T0.5b). */
export type MfaFailureReason =
  | 'ip_limited'
  | 'throttled'
  | 'malformed'
  | 'wrong_code'
  | 'no_factor'
  | 'step_gone'
  | 'phase_mismatch'
  | 'challenge_invalid'
  | 'credential_unknown'
  | 'credential_taken'
  | 'ceremony_failed';

export type SessionRotationCause = 'role_switch' | 'reauth' | 'password_change';

type EventName = LogEvent['event'];

const EVENT_FIELDS: { readonly [K in EventName]: readonly string[] } = {
  request_completed: ['method', 'route', 'status', 'durationMs', 'ray'],
  request_failed: ['errorName', 'frames'],
  config_invalid: ['issues'],
  'auth.login_succeeded': ['personId'],
  'auth.login_failed': ['reason'],
  'auth.failure_pattern': ['personId'],
  'audit.write_failed': ['action', 'personId'],
  'audit.notice_unreadable': ['auditId'],
  'auth.session_rotated': ['personId', 'cause'],
  'auth.logged_out': ['personId'],
  'auth.mfa_pending': ['personId', 'stage'],
  'auth.mfa_grant_missing': ['personId'],
  'auth.mfa_succeeded': ['personId', 'factor'],
  'auth.mfa_failed': ['personId', 'reason', 'webauthn'],
  'auth.mfa_failure_pattern': ['personId'],
  'auth.passkey_counter_rollback': ['personId'],
  'auth.mfa_recovery_used': ['personId', 'kind'],
  'auth.mfa_factor_staged': ['personId', 'factor'],
  'auth.mfa_enrolled': ['personId'],
  'auth.mfa_key_unknown': ['ring', 'keyId'],
  'notes.unreadable': ['reason', 'keyId'],
  'notes.resealed': ['moved', 'waiting', 'unreadable'],
  'auth.mfa_reset_by_peer': ['actorId', 'personId'],
  'person.erased': ['personId', 'mode', 'statements'],
  'job.completed': ['job', 'durationMs'],
  'job.unknown_schedule': [],
  'job.skipped': ['job', 'reason'],
  'job.failed': ['job', 'errorName', 'frames'],
  'accounts.cleaned': ['sessions', 'throttleRows', 'complete'],
  'notifications.cleaned': ['notices', 'complete'],
  'push.delivered': ['sent', 'gone', 'failed'],
  'push.refused': ['statuses'],
  'backup.written': ['rows', 'parts', 'bytes', 'sha256'],
  'backup.attempt_failed': ['attempt', 'errorName'],
  'backup.alert_failed': ['errorName'],
  'backup.download_broken': ['errorName'],
  'backup.incomplete': ['unclassifiedTables', 'changedTables', 'unrestorableValues'],
  'backup.stale': ['ageMs'],
  'browser.error': ['kind', 'name', 'area', 'release'],
  'browser.vitals': ['area', 'device', 'lcpMs', 'inpMs', 'clsMilli'],
  'errors.unreadable': ['reason'],
  'errors.burst': ['server', 'app'],
  'audit.digest_written': ['check', 'rows', 'lastId'],
  'audit.digest_mismatch': ['check', 'rows', 'lastId'],
  'audit.digest_alert': ['missing', 'mismatch'],
  'erasure.ledger_difference': ['revived', 'missing', 'unknown', 'weaker'],
  'erasure.ledger_compared': ['revived', 'missing', 'unknown', 'weaker'],
  'erasure.ledger_written': ['entries'],
  'erasure.ledger_unwritten': ['waiting', 'oldestAgeMs'],
  'erasure.request_finished': ['erasureRequest', 'outcome'],
  'erasure.requests_not_migrated': [],
  'restore.access_taken_away': ['changes'],
};

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

export type LogSink = (level: LogLevel, line: string) => void;

export interface Logger {
  debug(event: LogEvent): void;
  info(event: LogEvent): void;
  warn(event: LogEvent): void;
  error(event: LogEvent): void;
}

export interface LoggerOptions {
  readonly minLevel: LogLevel;
  readonly trace?: TraceContext;
  readonly sink?: LogSink;
}

export const consoleSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

/** Keeps only the allowlisted fields of an event. */
export function pickEventFields(event: LogEvent): Record<string, unknown> {
  const source = event as unknown as Readonly<Record<string, unknown>>;
  const picked: Record<string, unknown> = { event: event.event };
  for (const field of EVENT_FIELDS[event.event]) picked[field] = source[field];
  return picked;
}

export function createLogger(options: LoggerOptions): Logger {
  const sink = options.sink ?? consoleSink;
  const threshold = LEVELS.indexOf(options.minLevel);
  const trace = options.trace;
  const write = (level: LogLevel, event: LogEvent): void => {
    if (LEVELS.indexOf(level) < threshold) return;
    const line: Record<string, unknown> = { level };
    if (trace !== undefined) {
      line['requestId'] = trace.requestId;
      line['correlationId'] = trace.correlationId;
      line['causationId'] = trace.causationId;
      line['origin'] = trace.origin;
    }
    sink(level, JSON.stringify({ ...line, ...pickEventFields(event) }));
  };
  return {
    debug: (event) => write('debug', event),
    info: (event) => write('info', event),
    warn: (event) => write('warn', event),
    error: (event) => write('error', event),
  };
}

/** The stack frames of an error, without its message (messages can carry data). */
export function stackFrames(error: unknown, limit = 20): string[] {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  return error.stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, limit);
}
