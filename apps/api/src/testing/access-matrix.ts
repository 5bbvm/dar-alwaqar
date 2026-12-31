// The access matrix, pure part (D-086): the shape of a route's cases, and the check that a table
// leaves nothing out. A module states its cases as plain data in `access.cases.ts`; the one runner
// (`access-matrix.workerd.ts`) turns exactly those objects into tests, so a skipped or absent case
// cannot satisfy the route inventory.
import type { Role } from '@dar-alwaqar/shared';
import type { RouteDeclaration } from '../platform/http/define-route.ts';

/**
 * A request in a case. String values may use placeholders the runner fills in: `{self}` (the
 * caller's person ID), `{other}` (another person's ID), `{peer}` (another admin's ID), `{erased}`
 * (someone whose data was erased), `{missing}` (an ID nobody has), `{fresh}` (one for a new person),
 * `{student}` (a student without an account), `{parent}` (someone with an active parent account),
 * `{teacher}` (someone with an active teacher account), `{section}` (a new section, at version 1),
 * `{enrollment}` (the open enrolment of `{enrolled}`, another student, since today), `{today}`,
 * `{tomorrow}` (tomorrow at the center), `{meeting}` (a section that meets today at minute 960),
 * `{closure}` (a day of 2000 without classes), `{role}` (the caller's role) and `{password}` (the seeded account's password). A foreign case's
 * `{other}`, `{peer}` or `{erased}` becomes `{missing}` in the path and the body alike.
 */
export interface CaseRequest {
  /** Defaults to the route's path. */
  readonly path?: string;
  readonly body?: unknown;
}

export type AccessCase =
  /** A public route: an anonymous request reaches the handler, and is never refused for lack of a session. */
  | { readonly kind: 'public'; readonly request?: CaseRequest; readonly status: number }
  /** A `none` route: a caller holding this role gets through. */
  | {
      readonly kind: 'allowed';
      readonly role: Role;
      readonly request?: CaseRequest;
      readonly status: number;
    }
  /** A policy route: a caller holding this role reaches their own resource. */
  | {
      readonly kind: 'own';
      readonly role: Role;
      readonly request: CaseRequest;
      readonly status: number;
    }
  /** A policy route: the same role asks for someone else's resource and gets the 404 a missing one gets. */
  | { readonly kind: 'foreign'; readonly role: Role; readonly request: CaseRequest }
  /**
   * A pending route (T0.5b): a live step of the route's purpose gets through. `phase` seeds the
   * person's MFA state first; `code`, when given, is the problem code the handler must answer with,
   * so a refusal by the handler is told apart from the guard's.
   */
  | {
      readonly kind: 'pending';
      readonly purpose: 'verify' | 'enroll';
      readonly phase?: 'active' | 'recovering';
      readonly request?: CaseRequest;
      readonly status: number;
      readonly code?: string;
    };

/** One route's cases, as a module exports them. */
export interface RouteAccessCases {
  /** The register key, e.g. `GET /api/auth/me`. */
  readonly route: string;
  readonly cases: readonly AccessCase[];
}

/**
 * What is wrong with a table, given the route's declaration. Empty means complete: every declared
 * role has its case, a policy route has a foreign case for each role, and nothing is superfluous.
 * `undefined` as the declaration means the key names no declared route.
 */
export function tableProblems(
  table: RouteAccessCases,
  declaration: RouteDeclaration | undefined,
): string[] {
  const where = table.route;
  if (declaration === undefined) return [`${where}: not a declared route`];
  const problems: string[] = [];
  const count = (kind: AccessCase['kind'], role?: Role): number =>
    table.cases.filter(
      (candidate) =>
        candidate.kind === kind &&
        (role === undefined || ('role' in candidate && candidate.role === role)),
    ).length;

  if (declaration.access === 'public') {
    if (count('public') !== 1)
      problems.push(`${where}: a public route needs exactly one public case`);
    if (table.cases.length !== count('public')) {
      problems.push(`${where}: a public route takes only a public case`);
    }
    return problems;
  }

  if (declaration.access === 'pending') {
    const pending = table.cases.filter((candidate) => candidate.kind === 'pending');
    if (pending.length !== 1 || table.cases.length !== 1) {
      problems.push(`${where}: a pending route takes exactly one pending case`);
    }
    if (pending.some((candidate) => candidate.purpose !== declaration.purpose)) {
      problems.push(`${where}: the pending case names another purpose`);
    }
    return problems;
  }

  if (count('public') > 0) problems.push(`${where}: a public case on a route that needs a session`);
  if (count('pending') > 0)
    problems.push(`${where}: a pending case on a route that needs a session`);
  const policy = declaration.ownership.kind === 'policy';
  for (const role of declaration.roles) {
    if (policy) {
      if (count('own', role) !== 1) problems.push(`${where}: no own case for ${role}`);
      if (count('foreign', role) !== 1) problems.push(`${where}: no foreign case for ${role}`);
      if (count('allowed', role) > 0)
        problems.push(`${where}: use own and foreign cases for ${role}`);
    } else {
      if (count('allowed', role) !== 1) problems.push(`${where}: no allowed case for ${role}`);
      if (count('own', role) > 0 || count('foreign', role) > 0) {
        problems.push(
          `${where}: ${role} has a foreign or own case on a route with no ownership policy`,
        );
      }
    }
  }
  for (const candidate of table.cases) {
    if ('role' in candidate && !declaration.roles.includes(candidate.role)) {
      problems.push(`${where}: a case for ${candidate.role}, which the route does not allow`);
    }
  }
  return problems;
}

/** Strips the per-request fields, so two problem bodies can be compared. */
export function withoutRequestFields(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const { requestId: _requestId, ...rest } = body as Record<string, unknown>;
  return rest;
}

/** Replaces `{placeholder}` tokens in every string of a JSON-like value. */
export function fill(value: unknown, vars: Readonly<Record<string, string>>): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(/\{(\w+)\}/g, (token, name: string) => vars[name] ?? token);
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, vars));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item, vars)]));
  }
  return value;
}
