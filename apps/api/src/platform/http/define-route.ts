// Every route is declared through defineRoute (D-062): it states who may call it, a request body is
// always required (an optional body would skip validation), and the standard problem response is
// part of the contract. The access register lets the route-inventory test check every route.
import { createRoute, type RouteConfig } from '@hono/zod-openapi';
import { PROBLEM_CONTENT_TYPE, ProblemSchema } from './problem.ts';

/** `public`, or a role-and-ownership rule that T0.6's authorization layer enforces. */
export type RouteAccess = 'public' | { readonly roles: readonly string[] };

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
  config: R & { readonly access: RouteAccess },
): R & { readonly getRoutingPath: () => string } {
  const { access, ...route } = config;
  const key = routeKey(route.method, route.path);
  if (access !== 'public') {
    throw new Error(`${key}: only public routes exist until T0.6 builds authorization`);
  }
  if (route.request?.body !== undefined && route.request.body.required !== true) {
    throw new Error(`${key}: a request body must be required (D-062)`);
  }
  accessRegister.set(key, access);
  return createRoute({
    ...route,
    responses: { ...route.responses, default: problemResponse },
  } as unknown as R) as R & { readonly getRoutingPath: () => string };
}
