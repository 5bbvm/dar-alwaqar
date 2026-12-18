// Every route is declared through defineRoute (D-062, D-086): it states who may call it, a request
// body is always required (an optional body would skip validation), and the standard problem
// response is part of the contract. Access is deny-by-default: `public`, an object that names the
// roles allowed and the ownership rule (omitting either is a type error), or `{ pending: purpose }`
// for a second-factor step, which is reachable with a `__Host-mfa` step only, never with a session. The register lets the
// route-inventory test and the access-matrix helper check every route.
//
// GET and HEAD never change state: that rule is enforced by the route-inventory test, which records
// every write a GET makes, and not at runtime. The one platform-owned exception is the session's
// sliding-expiry touch (at most one `UPDATE sessions` every five minutes), documented in ARCHITECTURE.
import { ROLES, type Role } from '@dar-alwaqar/shared';
import { createRoute, type RouteConfig } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { accessGuard } from './auth.ts';
import { payloadTooLarge } from './errors.ts';
import { API_BODY_LIMIT_BYTES } from './limits.ts';
import { type OwnershipPolicyRef, POLICY_NAME } from './ownership.ts';
import { PENDING_PURPOSES, type PendingPurpose, pendingGuard } from './pending.ts';
import { PROBLEM_CONTENT_TYPE, ProblemSchema } from './problem.ts';

/** A route that needs no ownership rule, with the reason (for example "reads the caller's own session"). */
export interface NoOwnership {
  readonly none: string;
}

/** The roles allowed and the ownership rule of a route that needs a session. Nothing has a default. */
export interface RouteAccessRule {
  /** Never empty. The caller's active role must be one of these, else 403. */
  readonly roles: readonly [Role, ...Role[]];
  /** Required: a policy reference, or `{ none: reason }`. Omitting it is a type error. */
  readonly ownership: OwnershipPolicyRef | NoOwnership;
  /** Reachable while the account still owes a password change (logout, me, the change itself). */
  readonly duringPasswordChange?: true;
  /** The password must have been proven this recently (D-040). */
  readonly reauthWithinMs?: number;
}

/** A second-factor route (T0.5b): only a live pending step of this purpose reaches it. */
export interface PendingAccessRule {
  readonly pending: PendingPurpose;
}

export type RouteAccess = 'public' | RouteAccessRule | PendingAccessRule;

/** What a route declares on top of its OpenAPI definition. */
export interface RouteGuards {
  readonly access: RouteAccess;
  /** A lower body ceiling for this route only, checked before anything else (D-109). */
  readonly bodyLimitBytes?: number;
}

/** What the register keeps about a route, for the inventory and the access matrix. */
export type RouteDeclaration =
  | { readonly access: 'public' }
  | { readonly access: 'pending'; readonly purpose: PendingPurpose }
  | {
      readonly access: 'authenticated';
      readonly roles: readonly Role[];
      readonly ownership:
        | { readonly kind: 'policy'; readonly name: string }
        | { readonly kind: 'none'; readonly reason: string };
      readonly duringPasswordChange: boolean;
      readonly reauthWithinMs: number | undefined;
    };

const accessRegister = new Map<string, RouteDeclaration>();

/** The register key: an upper-case method and the OpenAPI path. */
export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

/** Every route declared so far, with its access declaration. */
export function declaredRoutes(): ReadonlyMap<string, RouteDeclaration> {
  return accessRegister;
}

const problemResponse = {
  description: 'An error, as RFC 9457 problem details',
  content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } },
} as const;

/** Names of the `{param}` segments of an OpenAPI path. */
function pathParams(path: string): string[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '');
}

function declare(key: string, path: string, access: RouteAccess): RouteDeclaration {
  if (access === 'public') return { access: 'public' };
  if ('pending' in access) {
    if (!PENDING_PURPOSES.includes(access.pending) || Object.keys(access).length !== 1) {
      throw new Error(`${key}: a pending route names one purpose and nothing else (T0.5b)`);
    }
    return { access: 'pending', purpose: access.pending };
  }
  // Runtime checks as well as the types: a route built from loose data still fails to load.
  if (!Array.isArray(access.roles) || access.roles.length === 0) {
    throw new Error(`${key}: an authenticated route needs at least one role (D-086)`);
  }
  if (!access.roles.every((role) => ROLES.includes(role))) {
    throw new Error(`${key}: unknown role in the access declaration (D-086)`);
  }
  if (new Set(access.roles).size !== access.roles.length) {
    throw new Error(`${key}: the role list has duplicates (D-086)`);
  }
  const { ownership } = access;
  if (typeof ownership !== 'object' || ownership === null) {
    throw new Error(`${key}: an authenticated route must declare its ownership (D-086)`);
  }
  if ('none' in ownership) {
    if (typeof ownership.none !== 'string' || ownership.none.trim() === '') {
      throw new Error(`${key}: ownership "none" needs a reason (D-086)`);
    }
    if (pathParams(path).length > 0) {
      throw new Error(
        `${key}: a route with path parameters names a resource and needs an ownership policy (D-086)`,
      );
    }
    return {
      access: 'authenticated',
      roles: [...access.roles],
      ownership: { kind: 'none', reason: ownership.none },
      duringPasswordChange: access.duringPasswordChange === true,
      reauthWithinMs: access.reauthWithinMs,
    };
  }
  const policy: unknown = Reflect.get(ownership, 'policy');
  if (typeof policy !== 'string' || !POLICY_NAME.test(policy)) {
    throw new Error(`${key}: ownership needs a policy name or "none" with a reason (D-086)`);
  }
  return {
    access: 'authenticated',
    roles: [...access.roles],
    ownership: { kind: 'policy', name: policy },
    duringPasswordChange: access.duringPasswordChange === true,
    reauthWithinMs: access.reauthWithinMs,
  };
}

export function defineRoute<const R extends RouteConfig>(
  config: R & RouteGuards,
): R & { readonly getRoutingPath: () => string } {
  const { access, bodyLimitBytes, ...route } = config;
  if (
    bodyLimitBytes !== undefined &&
    !(bodyLimitBytes > 0 && bodyLimitBytes < API_BODY_LIMIT_BYTES)
  ) {
    throw new Error(`${routeKey(route.method, route.path)}: a body limit may only lower the API's`);
  }
  const key = routeKey(route.method, route.path);
  if (route.request?.body !== undefined && route.request.body.required !== true) {
    throw new Error(`${key}: a request body must be required (D-062)`);
  }
  const declaration = declare(key, route.path, access);
  accessRegister.set(key, declaration);
  const middleware =
    declaration.access === 'authenticated'
      ? [
          accessGuard({
            roles: declaration.roles,
            duringPasswordChange: declaration.duringPasswordChange,
            reauthWithinMs: declaration.reauthWithinMs,
          }),
        ]
      : declaration.access === 'pending'
        ? [pendingGuard(declaration.purpose)]
        : [];
  const limit =
    bodyLimitBytes === undefined
      ? []
      : [bodyLimit({ maxSize: bodyLimitBytes, onError: payloadTooLarge })];
  return createRoute({
    ...route,
    middleware: [...limit, ...middleware],
    responses: { ...route.responses, default: problemResponse },
  } as unknown as R) as R & { readonly getRoutingPath: () => string };
}
