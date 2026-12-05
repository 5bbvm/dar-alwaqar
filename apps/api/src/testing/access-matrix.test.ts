// The access-matrix helper's own tests (D-086): a table that leaves something out is rejected.
import { describe, expect, it } from 'vitest';
import type { RouteDeclaration } from '../platform/http/define-route.ts';
import {
  type AccessCase,
  fill,
  type RouteAccessCases,
  tableProblems,
  withoutRequestFields,
} from './access-matrix.ts';

const noneRoute = (roles: readonly string[]): RouteDeclaration =>
  ({
    access: 'authenticated',
    roles,
    ownership: { kind: 'none', reason: 'own session' },
    duringPasswordChange: false,
    reauthWithinMs: undefined,
  }) as RouteDeclaration;
const policyRoute = (roles: readonly string[]): RouteDeclaration =>
  ({
    access: 'authenticated',
    roles,
    ownership: { kind: 'policy', name: 'things.own' },
    duringPasswordChange: false,
    reauthWithinMs: undefined,
  }) as RouteDeclaration;

const table = (cases: readonly AccessCase[], route = 'GET /api/x'): RouteAccessCases => ({
  route,
  cases,
});
const allowed = (role: 'teacher' | 'student'): AccessCase => ({
  kind: 'allowed',
  role,
  status: 200,
});
const own = (role: 'teacher' | 'student'): AccessCase => ({
  kind: 'own',
  role,
  request: { path: '/x/{self}' },
  status: 200,
});
const foreign = (role: 'teacher' | 'student'): AccessCase => ({
  kind: 'foreign',
  role,
  request: { path: '/x/{other}' },
});

describe('tableProblems', () => {
  it('rejects a table for a route nobody declared', () => {
    expect(tableProblems(table([allowed('teacher')], 'GET /api/typo'), undefined)).toEqual([
      'GET /api/typo: not a declared route',
    ]);
  });

  it('accepts a complete table for a "none" route', () => {
    expect(
      tableProblems(
        table([allowed('teacher'), allowed('student')]),
        noneRoute(['teacher', 'student']),
      ),
    ).toEqual([]);
  });

  it('rejects a table that omits a declared role', () => {
    expect(tableProblems(table([allowed('teacher')]), noneRoute(['teacher', 'student']))).toEqual([
      'GET /api/x: no allowed case for student',
    ]);
  });

  it('rejects a case for a role the route does not allow, and a duplicate case', () => {
    expect(
      tableProblems(table([allowed('teacher'), allowed('student')]), noneRoute(['teacher'])),
    ).toEqual(['GET /api/x: a case for student, which the route does not allow']);
    expect(
      tableProblems(table([allowed('teacher'), allowed('teacher')]), noneRoute(['teacher'])),
    ).toEqual(['GET /api/x: no allowed case for teacher']);
  });

  it('rejects a foreign case on a route with no ownership policy', () => {
    expect(
      tableProblems(table([allowed('teacher'), foreign('teacher')]), noneRoute(['teacher'])),
    ).toEqual([
      'GET /api/x: teacher has a foreign or own case on a route with no ownership policy',
    ]);
  });

  it('requires an own and a foreign case for every role on a policy route', () => {
    expect(
      tableProblems(table([own('teacher'), foreign('teacher')]), policyRoute(['teacher'])),
    ).toEqual([]);
    expect(tableProblems(table([own('teacher')]), policyRoute(['teacher']))).toEqual([
      'GET /api/x: no foreign case for teacher',
    ]);
    expect(tableProblems(table([foreign('teacher')]), policyRoute(['teacher']))).toEqual([
      'GET /api/x: no own case for teacher',
    ]);
    expect(
      tableProblems(
        table([own('teacher'), foreign('teacher'), own('student')]),
        policyRoute(['teacher', 'student']),
      ),
    ).toEqual(['GET /api/x: no foreign case for student']);
    expect(
      tableProblems(
        table([own('teacher'), foreign('teacher'), allowed('teacher')]),
        policyRoute(['teacher']),
      ),
    ).toEqual(['GET /api/x: use own and foreign cases for teacher']);
  });

  it('takes exactly one public case on a public route, and none on a protected one', () => {
    const publicCase: AccessCase = { kind: 'public', status: 200 };
    expect(tableProblems(table([publicCase]), { access: 'public' })).toEqual([]);
    expect(tableProblems(table([]), { access: 'public' })).toEqual([
      'GET /api/x: a public route needs exactly one public case',
    ]);
    expect(tableProblems(table([publicCase, allowed('teacher')]), { access: 'public' })).toEqual([
      'GET /api/x: a public route takes only a public case',
    ]);
    expect(tableProblems(table([publicCase, allowed('teacher')]), noneRoute(['teacher']))).toEqual([
      'GET /api/x: a public case on a route that needs a session',
    ]);
  });
});

describe('fill and withoutRequestFields', () => {
  it('replaces placeholders in strings, arrays and objects, and leaves unknown ones alone', () => {
    expect(
      fill(
        { a: '/x/{self}', b: ['{role}', 7, null], c: { d: '{nope}' } },
        { self: 'S', role: 'R' },
      ),
    ).toEqual({ a: '/x/S', b: ['R', 7, null], c: { d: '{nope}' } });
  });

  it('strips the request ID and leaves other values untouched', () => {
    expect(withoutRequestFields({ code: 'not_found', requestId: 'r' })).toEqual({
      code: 'not_found',
    });
    expect(withoutRequestFields('plain')).toBe('plain');
    expect(withoutRequestFields([1])).toEqual([1]);
    expect(withoutRequestFields(null)).toBeNull();
  });
});
