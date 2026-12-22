// Composition root: platform middleware, then the domain modules (D-062).
import { OpenAPIHono } from '@hono/zod-openapi';
import {
  createAccountsErasure,
  createAccountsModule,
  createSessionResolver,
} from './modules/accounts/index.ts';
import { auditModule, createAuditErasure } from './modules/audit/index.ts';
import { healthModule } from './modules/health/index.ts';
import {
  createMfaErasure,
  createPendingResolver,
  createSecondFactorGate,
  mfaModule,
} from './modules/mfa/index.ts';
import { createErasureService } from './modules/people/index.ts';
import type { AppConfig } from './platform/config/schema.ts';
import type { ErasureParticipant } from './platform/erasure/participant.ts';
import { sessionContext } from './platform/http/auth.ts';
import { csrf } from './platform/http/csrf.ts';
import { normalizeThrown, notFound, onError, validationHook } from './platform/http/errors.ts';
import { apiBodyLimit } from './platform/http/limits.ts';
import { type PendingResolver, pendingContext } from './platform/http/pending.ts';
import type { SessionResolver } from './platform/http/principal.ts';
import { problem } from './platform/http/problem.ts';
import { requestContext } from './platform/http/request-context.ts';
import { securityHeaders } from './platform/http/security-headers.ts';
import type { ApiApp, ApiModule, AppDeps, AppEnv } from './platform/http/types.ts';
import type { LogSink } from './platform/observability/logger.ts';

/** The registry: a new module is added here, and nowhere else. */
export const MODULES: readonly ApiModule[] = [
  healthModule,
  // Accounts' login opens an admin's second-factor step through the mfa module's gate (T0.5b).
  createAccountsModule({ secondFactor: createSecondFactorGate }),
  // The second-factor routes: verify, enrol and the peer reset (T0.5b).
  mfaModule,
  // The admins' security notices (T0.5b).
  auditModule,
];

/**
 * The erasure participants (D-089): every module that holds person-linked rows adds its own here, and
 * nowhere else. The coverage test checks this list against the migrated schema.
 */
export function erasureParticipants(deps: AppDeps): readonly ErasureParticipant[] {
  return [createAccountsErasure(deps), createAuditErasure(), createMfaErasure(deps)];
}

/** The erasure service, wired with every participant. No route calls it yet (ROADMAP). */
export function createErasure(deps: AppDeps) {
  return createErasureService(deps, erasureParticipants(deps));
}

export interface AppOptions {
  /** Test-only modules (never passed by the Worker entry). */
  readonly extraModules?: readonly ApiModule[];
  /** Test-only: replaces a registered module, by name (for example accounts with other limits). */
  readonly moduleOverrides?: Readonly<Record<string, ApiModule>>;
  /** Test-only: replaces the session resolver. */
  readonly sessionResolver?: SessionResolver;
  /** Test-only: replaces the pending (second-factor step) resolver. */
  readonly pendingResolver?: PendingResolver;
  /** Where log lines go; defaults to the console. */
  readonly logSink?: LogSink;
}

export function createApp(deps: AppDeps, options: AppOptions = {}): ApiApp {
  const { config } = deps;
  const app = new OpenAPIHono<AppEnv>({ strict: true, defaultHook: validationHook });
  app.use(
    '*',
    requestContext({
      minLevel: config.environment === 'development' ? 'debug' : 'info',
      ...(options.logSink === undefined ? {} : { sink: options.logSink }),
    }),
  );
  app.use('*', securityHeaders);
  app.use('*', apiBodyLimit);
  app.use('*', normalizeThrown);
  // CSRF runs before the session is read: a cross-origin request never reaches the database.
  app.use('*', csrf(config.appOrigin));
  app.use('*', sessionContext(options.sessionResolver ?? createSessionResolver(deps)));
  // The second-factor step's cookie, read lazily like the session: only pending routes resolve it.
  app.use('*', pendingContext(options.pendingResolver ?? createPendingResolver(deps)));
  const registered = MODULES.map((module) => options.moduleOverrides?.[module.name] ?? module);
  for (const module of [...registered, ...(options.extraModules ?? [])]) module.register(app, deps);
  app.notFound(notFound);
  app.onError(onError);
  return app;
}

/**
 * The app served when a binding is missing (D-111): every request gets a 503 `internal_error`, with
 * the same headers, request ID and access log as the real app, and nothing reaches a module.
 */
export function createUnavailableApp(config: AppConfig, options: AppOptions = {}): ApiApp {
  const app = new OpenAPIHono<AppEnv>({ strict: true });
  app.use(
    '*',
    requestContext({
      minLevel: config.environment === 'development' ? 'debug' : 'info',
      ...(options.logSink === undefined ? {} : { sink: options.logSink }),
    }),
  );
  app.use('*', securityHeaders);
  app.all('/*', (c) => problem(c, 503, 'internal_error'));
  return app;
}
