// Composition root: platform middleware, then the domain modules (D-062).
import { OpenAPIHono } from '@hono/zod-openapi';
import { healthModule } from './modules/health/index.ts';
import type { AppConfig } from './platform/config/schema.ts';
import { normalizeThrown, notFound, onError, validationHook } from './platform/http/errors.ts';
import { apiBodyLimit } from './platform/http/limits.ts';
import { requestContext } from './platform/http/request-context.ts';
import { securityHeaders } from './platform/http/security-headers.ts';
import type { ApiApp, ApiModule, AppDeps, AppEnv } from './platform/http/types.ts';
import type { LogSink } from './platform/observability/logger.ts';

/** The registry: a new module is added here, and nowhere else. */
export const MODULES: readonly ApiModule[] = [healthModule];

export interface AppOptions {
  /** Test-only modules (never passed by the Worker entry). */
  readonly extraModules?: readonly ApiModule[];
  /** Where log lines go; defaults to the console. */
  readonly logSink?: LogSink;
}

export function createApp(config: AppConfig, deps: AppDeps, options: AppOptions = {}): ApiApp {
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
  for (const module of [...MODULES, ...(options.extraModules ?? [])]) module.register(app, deps);
  app.notFound(notFound);
  app.onError(onError);
  return app;
}
