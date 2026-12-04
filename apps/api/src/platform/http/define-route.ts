// Every route is declared through defineRoute (D-062): it states who may call it, a request body is
// always required (an optional body would skip validation), and the standard problem response is
// part of the contract. The access register lets the route-inventory test check every route.
//
// Access is `public` or `authenticated`; role and ownership rules arrive with T0.6. GET and HEAD
// never change state: that rule is enforced by the route-inventory test, which records every write
// a GET makes, and not at runtime. The one platform-owned exception is the session's sliding-expiry
// touch (at most one `UPDATE sessions` every five minutes), documented in ARCHITECTURE.
import { createRoute, type RouteConfig } from '@hono/zod-openapi';
import { accessGuard } from './auth.ts';
import { PROBLEM_CONTENT_TYPE, ProblemSchema } from './problem.ts';

export type RouteAccess = 'public' | 'authenticated';

/** What a route declares on top of its OpenAPI definition. */
export interface RouteGuards {
  readonly access: RouteAccess;
  /** `authenticated` routes only: reachable while the account still owes a password change. */
  readonly duringPasswordChange?: true;
  /** `authenticated` routes only: the password must have been proven this recently (D-040). */
  readonly reauthWithinMs?: number;
}

const accessRegister = new Map<string, RouteAccess>();

/** The register key: an upper-case method and the OpenAPI path. */
export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

/** Every route declared so far, with its access rule. */
export function declaredRoutes(): ReadonlyMap<string, RouteAccess> {
  return accessRegister;
}

const problemResponse = {
  description: 'An error, as RFC 9457 problem details',
  content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } },
} as const;

export function defineRoute<const R extends RouteConfig>(
  config: R & RouteGuards,
): R & { readonly getRoutingPath: () => string } {
  const { access, duringPasswordChange, reauthWithinMs, ...route } = config;
  const key = routeKey(route.method, route.path);
  if (route.request?.body !== undefined && route.request.body.required !== true) {
    throw new Error(`${key}: a request body must be required (D-062)`);
  }
  if (access === 'public' && (duringPasswordChange !== undefined || reauthWithinMs !== undefined)) {
    throw new Error(
      `${key}: password-change and re-authentication guards need an authenticated route`,
    );
  }
  accessRegister.set(key, access);
  const middleware =
    access === 'authenticated'
      ? [accessGuard({ duringPasswordChange: duringPasswordChange === true, reauthWithinMs })]
      : [];
  return createRoute({
    ...route,
    middleware,
    responses: { ...route.responses, default: problemResponse },
  } as unknown as R) as R & { readonly getRoutingPath: () => string };
}
