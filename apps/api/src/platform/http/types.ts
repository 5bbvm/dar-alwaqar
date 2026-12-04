import type { TraceContext } from '@dar-alwaqar/shared';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Logger } from '../observability/logger.ts';

/** Per-request scope, passed explicitly (D-060): the trace and a logger bound to it. */
export interface RequestScope {
  readonly trace: TraceContext;
  readonly logger: Logger;
}

export interface AppEnv {
  Variables: { scope: RequestScope };
}

export type ApiApp = OpenAPIHono<AppEnv>;

/** A domain module's public registration hook (D-062). */
export interface ApiModule {
  readonly name: string;
  register(app: ApiApp): void;
}
