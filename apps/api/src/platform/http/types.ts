import type { TraceContext } from '@dar-alwaqar/shared';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { AppConfig } from '../config/schema.ts';
import type { PasswordHasher } from '../crypto/password-hasher.ts';
import type { Database } from '../db/database.ts';
import type { ErrorCounter } from '../observability/error-counter.ts';
import type { Logger } from '../observability/logger.ts';
import type { PushTransport } from '../push/transport.ts';
import type { RateLimiter } from '../ratelimit/binding.ts';
import type { ObjectReader } from '../storage/object-store.ts';
import type { PendingPrincipal, PendingState } from './pending.ts';
import type { AuthState, Principal } from './principal.ts';

/** Per-request scope, passed explicitly (D-060): the trace and a logger bound to it. */
export interface RequestScope {
  readonly trace: TraceContext;
  readonly logger: Logger;
}

export interface AppEnv {
  Variables: {
    scope: RequestScope;
    auth: AuthState;
    /** Set by the access guard on every `authenticated` route, never on a public one. */
    principal: Principal | undefined;
    /** The `__Host-mfa` cookie's lazy lookup (T0.5b): a second-factor step, never a session. */
    pending: PendingState;
    /** Set by the pending guard on every `pending` route, never on any other. */
    pendingPrincipal: PendingPrincipal | undefined;
  };
}

export type ApiApp = OpenAPIHono<AppEnv>;

/**
 * Platform services built once by the composition root and handed to every module (D-072, D-080):
 * the validated configuration, the database, the password hasher, the per-IP login and report limiters,
 * the backups to read, the error counter, and the push transport.
 */
export interface AppDeps {
  readonly config: AppConfig;
  readonly db: Database;
  readonly passwordHasher: PasswordHasher;
  readonly loginIpLimiter: RateLimiter;
  /** The backups bucket, to list and read only (D-108). */
  readonly backups: ObjectReader;
  /** The web app's reports, per address and kind (D-109). */
  readonly reportIpLimiter: RateLimiter;
  /** Counts errors without personal data, for the alert (D-109). */
  readonly errors: ErrorCounter;
  /** Sends to the phones' push services (D-143). */
  readonly push: PushTransport;
}

/** A domain module's public registration hook (D-062). */
export interface ApiModule {
  readonly name: string;
  register(app: ApiApp, deps: AppDeps): void;
}
