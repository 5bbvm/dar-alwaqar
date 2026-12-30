// Helpers for tests that drive the real app against a real (isolated) D1: seeded accounts, request
// shortcuts that send a same-origin `Origin`, and a recorder for every write the app makes. Rows
// are inserted directly with the `sql` tag, which is acceptable here and nowhere else: tests are the
// only code that creates accounts before the admin tooling exists.
import type { Role } from '@dar-alwaqar/shared';
import { sha256Hex } from '../platform/crypto/digest.ts';
import { randomDigits, randomId, randomToken } from '../platform/crypto/tokens.ts';
import type { Database } from '../platform/db/database.ts';
import { sql } from '../platform/db/sql.ts';
import type { ApiApp } from '../platform/http/types.ts';
import { TEST_APP_ORIGIN } from './deps.ts';

export interface SeedOptions {
  /** A PHC string made by the test's hasher (hash once per file; the cost is real). */
  readonly passwordHash: string;
  readonly roles?: readonly Role[];
  readonly fullName?: string;
  readonly gender?: 'male' | 'female';
  readonly status?: 'active' | 'disabled';
  readonly mustChangePassword?: boolean;
  readonly temporaryPasswordExpiresAt?: number;
  readonly loginCode?: string;
}

export interface SeededAccount {
  readonly personId: string;
  readonly loginCode: string;
  readonly fullName: string;
  readonly roles: readonly Role[];
}

let lastLoginCode = Number(randomDigits(8));
/** Counted up from a random start: codes drawn one by one clashed now and then. */
const nextLoginCode = (): string => {
  lastLoginCode = (lastLoginCode + 1) % 100_000_000;
  return String(lastLoginCode).padStart(8, '0');
};

/** Inserts a person, their account and roles in one batch. Synthetic data only. */
export async function seedAccount(db: Database, options: SeedOptions): Promise<SeededAccount> {
  const personId = randomId();
  const loginCode = options.loginCode ?? nextLoginCode();
  const fullName = options.fullName ?? 'Synthetic Learner';
  const roles = options.roles ?? ['student'];
  const now = Date.now();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${personId}, ${fullName}, ${options.gender ?? 'female'}, 'active', ${now}, ${now})`,
    sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at, temporary_password_expires_at)
        VALUES (${personId}, ${loginCode}, ${options.passwordHash}, ${options.mustChangePassword === true ? 1 : 0},
                ${options.status ?? 'active'}, ${now}, ${now}, ${options.temporaryPasswordExpiresAt ?? null})`,
    ...roles.map(
      (role) => sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, ${role})`,
    ),
  ]);
  return { personId, loginCode, fullName, roles };
}

export interface SeedSessionOptions {
  readonly personId: string;
  readonly role: Role;
  readonly createdAt?: number;
  readonly lastSeenAt?: number;
  readonly idleExpiresAt?: number;
  readonly absoluteExpiresAt?: number;
  /** `null` means the password was never proven in this session. */
  readonly reauthAt?: number | null;
  /**
   * When the second factor was completed. Defaults to now for an admin session and to null for any
   * other, as sign-in writes them; an admin holder active in another role must pass it (T0.5b).
   */
  readonly mfaAt?: number | null;
}

const DAY = 86_400_000;

/** Inserts a session directly (for expiry and touch tests) and returns its raw token. */
export async function seedSession(db: Database, options: SeedSessionOptions): Promise<string> {
  const now = Date.now();
  const token = randomToken();
  await db.run(
    sql`INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
        VALUES (${await sha256Hex(token)}, ${options.personId}, ${options.role}, ${options.createdAt ?? now},
                ${options.lastSeenAt ?? now}, ${options.idleExpiresAt ?? now + 30 * DAY},
                ${options.absoluteExpiresAt ?? now + 90 * DAY}, ${options.reauthAt === undefined ? now : options.reauthAt},
                ${options.mfaAt === undefined ? (options.role === 'admin' ? now : null) : options.mfaAt})`,
  );
  return token;
}

/** Seeds a second-factor step (T0.5b) and returns its `__Host-mfa` token. */
export async function seedPending(
  db: Database,
  options: {
    readonly personId: string;
    readonly purpose: 'verify' | 'enroll';
    readonly createdAt?: number;
    readonly expiresAt?: number;
  },
): Promise<string> {
  const now = Date.now();
  const token = randomToken();
  await db.run(
    sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
        VALUES (${await sha256Hex(token)}, ${options.personId}, ${options.purpose},
                ${options.createdAt ?? now}, ${options.expiresAt ?? now + 600_000})`,
  );
  return token;
}

/** Seeds the person's MFA state in a phase, with a clean throttle (T0.5b). */
export async function seedMfaState(
  db: Database,
  personId: string,
  phase: 'active' | 'recovering' | 'awaiting_first_enrolment',
): Promise<void> {
  const now = Date.now();
  await db.run(
    sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                               window_started_at, window_failures, alerted_at, updated_at)
        VALUES (${personId}, ${phase}, ${phase === 'active' ? now : null}, 0, 0, ${now}, 0, NULL, ${now})`,
  );
}

export interface RequestOptions {
  readonly method?: string;
  readonly body?: unknown;
  /** The session token to send as the `__Host-session` cookie. */
  readonly token?: string | null;
  /** The second-factor step's token to send as the `__Host-mfa` cookie. */
  readonly pendingToken?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
  /** Defaults to the app origin; `null` sends none. */
  readonly origin?: string | null;
}

/** A same-origin request to the app, JSON in and out. */
export function send(app: ApiApp, path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  const origin = options.origin === undefined ? TEST_APP_ORIGIN : options.origin;
  if (origin !== null) headers['Origin'] = origin;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const cookies: string[] = [];
  if (options.token !== undefined && options.token !== null) {
    cookies.push(`__Host-session=${options.token}`);
  }
  if (options.pendingToken !== undefined && options.pendingToken !== null) {
    cookies.push(`__Host-mfa=${options.pendingToken}`);
  }
  if (cookies.length > 0) headers['Cookie'] = cookies.join('; ');
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  return Promise.resolve(
    app.request(`${TEST_APP_ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    }),
  );
}

/** The token a response installs in a cookie, or null when it sets none or only clears it. */
function cookieToken(response: Response, name: string): string | null {
  for (const cookie of response.headers.getSetCookie()) {
    const match = new RegExp(`^${name}=([A-Za-z0-9_-]+);`).exec(cookie);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

/** The session token a response installs, or null when it sets none or clears the cookie. */
export const tokenFrom = (response: Response): string | null =>
  cookieToken(response, '__Host-session');

/** The second-factor step's token a response installs (T0.5b), or null. */
export const pendingTokenFrom = (response: Response): string | null =>
  cookieToken(response, '__Host-mfa');

/**
 * Whether a statement changes data or state: a write, DDL or PRAGMA keyword anywhere outside string
 * literals, so a `WITH` statement that ends in an UPDATE is not mistaken for a read.
 */
export function isWriteStatement(text: string): boolean {
  const code = text.replaceAll(/'(?:[^']|'')*'/g, '');
  return /\b(?:INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|PRAGMA)\b|\bREPLACE\s+INTO\b/i.test(code);
}

/** A database wrapper that records the text of every statement, split into reads and writes. */
export function recordingDatabase(db: Database): {
  readonly db: Database;
  readonly reads: string[];
  readonly writes: string[];
} {
  const reads: string[] = [];
  const writes: string[] = [];
  const note = (text: string): void => {
    (isWriteStatement(text) ? writes : reads).push(text);
  };
  return {
    reads,
    writes,
    db: {
      all: (statement, row) => {
        note(statement.text);
        return db.all(statement, row);
      },
      first: (statement, row) => {
        note(statement.text);
        return db.first(statement, row);
      },
      run: (statement) => {
        note(statement.text);
        return db.run(statement);
      },
      snapshot: (statements) => {
        for (const statement of statements) note(statement.text);
        return db.snapshot(statements);
      },
      // Recorded once committed: a batch is atomic, so one that aborts (a guard) wrote nothing.
      commit: async (statements) => {
        const changes = await db.commit(statements);
        for (const statement of statements) note(statement.text);
        return changes;
      },
    },
  };
}
