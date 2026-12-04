// Composition root: platform middleware, then the domain modules (D-062).
import { OpenAPIHono } from '@hono/zod-openapi';
import { accountsModule, createSessionResolver } from './modules/accounts/index.ts';
import { healthModule } from './modules/health/index.ts';
import { sessionContext } from './platform/http/auth.ts';
import { csrf } from './platform/http/csrf.ts';
import { normalizeThrown, notFound, onError, validationHook } from './platform/http/errors.ts';
import { apiBodyLimit } from './platform/http/limits.ts';
import type { SessionResolver } from './platform/http/principal.ts';
import { requestContext } from './platform/http/request-context.ts';
import { securityHeaders } from './platform/http/security-headers.ts';
import type { ApiApp, ApiModule, AppDeps, AppEnv } from './platform/http/types.ts';
import type { LogSink } from './platform/observability/logger.ts';

/** The registry: a new module is added here, and nowhere else. */
export const MODULES: readonly ApiModule[] = [healthModule, accountsModule];

export interface AppOptions {
  /** Test-only modules (never passed by the Worker entry). */
  readonly extraModules?: readonly ApiModule[];
  /** Test-only: replaces a registered module, by name (for example accounts with other limits). */
  readonly moduleOverrides?: Readonly<Record<string, ApiModule>>;
  /** Test-only: replaces the session resolver (for example one that allows admin sessions). */
  readonly sessionResolver?: SessionResolver;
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
  const registered = MODULES.map((module) => options.moduleOverrides?.[module.name] ?? module);
  for (const module of [...registered, ...(options.extraModules ?? [])]) module.register(app, deps);
  app.notFound(notFound);
  app.onError(onError);
  return app;
}
