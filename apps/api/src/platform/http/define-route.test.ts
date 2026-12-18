import { z } from '@hono/zod-openapi';
import { describe, expect, it } from 'vitest';
import { declaredRoutes, defineRoute, routeKey } from './define-route.ts';
import { ownershipPolicy, requireOwned } from './ownership.ts';

const ok = { 200: { description: 'ok' } } as const;
const none = { none: 'reads only the caller own data' };

describe('defineRoute', () => {
  it('registers public routes and adds the problem response to the contract', () => {
    const route = defineRoute({
      method: 'get',
      path: '/api/x-test',
      access: 'public',
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('get', '/api/x-test'))).toEqual({ access: 'public' });
    expect(Object.keys(route.responses)).toEqual(['200', 'default']);
    expect('access' in route).toBe(false);
  });

  it('registers authenticated routes with their roles, ownership and guards', () => {
    defineRoute({
      method: 'get',
      path: '/api/y-test',
      access: { roles: ['teacher', 'student'], ownership: none },
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('get', '/api/y-test'))).toEqual({
      access: 'authenticated',
      roles: ['teacher', 'student'],
      ownership: { kind: 'none', reason: none.none },
      duringPasswordChange: false,
      reauthWithinMs: undefined,
    });
    defineRoute({
      method: 'post',
      path: '/api/y2-test/{id}',
      access: {
        roles: ['admin'],
        ownership: ownershipPolicy('y2.own'),
        duringPasswordChange: true,
        reauthWithinMs: 1000,
      },
      request: { params: z.object({ id: z.string() }) },
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('post', '/api/y2-test/{id}'))).toEqual({
      access: 'authenticated',
      roles: ['admin'],
      ownership: { kind: 'policy', name: 'y2.own' },
      duringPasswordChange: true,
      reauthWithinMs: 1000,
    });
  });

  it('does not compile without an ownership declaration or without a role (deny by default)', () => {
    // The two ts-expect-error lines below are the proof: if either call compiled, `tsc -b` would
    // fail on the unused directive. The calls also throw at load time.
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/no-owner-test',
        // @ts-expect-error `ownership` is required
        access: { roles: ['student'] },
        responses: ok,
      }),
    ).toThrow('must declare its ownership');
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/no-role-test',
        // @ts-expect-error `roles` may not be empty
        access: { roles: [], ownership: none },
        responses: ok,
      }),
    ).toThrow('needs at least one role');
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/no-access-test',
        // @ts-expect-error the old 'authenticated' access kind is gone
        access: 'authenticated',
        responses: ok,
      }),
    ).toThrow();
  });

  it('refuses a policy reference without a valid name, built at runtime past the types', () => {
    for (const ownership of [{ policy: '' }, { policy: 'Not A Name' }, {}]) {
      expect(() =>
        defineRoute({
          method: 'get',
          path: '/api/policy-name-test',
          access: { roles: ['student'], ownership: ownership as { policy: string } },
          responses: ok,
        }),
      ).toThrow('policy name');
    }
  });

  it('refuses an empty or blank reason for "none"', () => {
    for (const reason of ['', '   ']) {
      expect(() =>
        defineRoute({
          method: 'get',
          path: '/api/blank-test',
          access: { roles: ['student'], ownership: { none: reason } },
          responses: ok,
        }),
      ).toThrow('needs a reason');
    }
  });

  it('refuses "none" on a route with path parameters, and allows it with query parameters only', () => {
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/things/{thingId}',
        access: { roles: ['student'], ownership: none },
        request: { params: z.object({ thingId: z.string() }) },
        responses: ok,
      }),
    ).toThrow('names a resource and needs an ownership policy');
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/things-query',
        access: { roles: ['student'], ownership: none },
        request: { query: z.object({ page: z.string().optional() }) },
        responses: ok,
      }),
    ).not.toThrow();
  });

  it('refuses a role list with duplicates or an unknown role', () => {
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/dup-test',
        access: { roles: ['student', 'student'], ownership: none },
        responses: ok,
      }),
    ).toThrow('duplicates');
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/unknown-role-test',
        // @ts-expect-error not a role
        access: { roles: ['principal'], ownership: none },
        responses: ok,
      }),
    ).toThrow('unknown role');
  });

  it('refuses a non-object ownership at load time', () => {
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/bad-ownership-test',
        // @ts-expect-error ownership is an object
        access: { roles: ['student'], ownership: 'self' },
        responses: ok,
      }),
    ).toThrow('must declare its ownership');
  });

  it.each([
    ['missing', undefined],
    ['false', false],
  ])('rejects a body whose required flag is %s', (_label, required) => {
    const body = {
      content: { 'application/json': { schema: z.object({}) } },
      ...(required === undefined ? {} : { required }),
    };
    expect(() =>
      defineRoute({
        method: 'post',
        path: '/api/z-test',
        access: 'public',
        request: { body },
        responses: ok,
      }),
    ).toThrow('POST /api/z-test: a request body must be required (D-062)');
  });
});

describe('ownership', () => {
  it('names policies with dotted lower-case names', () => {
    expect(ownershipPolicy('records.own')).toEqual({ policy: 'records.own' });
    expect(Object.isFrozen(ownershipPolicy('records'))).toBe(true);
    for (const bad of ['', 'Records', 'a..b', 'a b', '1a']) {
      expect(() => ownershipPolicy(bad), bad).toThrow('dotted lower-case name');
    }
  });

  it('answers a foreign resource with the 404 a missing one gets', () => {
    expect(() => requireOwned(true)).not.toThrow();
    expect(() => requireOwned(false)).toThrow(
      expect.objectContaining({ status: 404, code: 'not_found' }),
    );
  });
});

describe('defineRoute body limits (D-109)', () => {
  it('only lowers the API-wide limit', () => {
    for (const bodyLimitBytes of [0, -1, 100_000, 200_000]) {
      expect(() =>
        defineRoute({
          method: 'post',
          path: `/api/limit-test-${bodyLimitBytes}`,
          access: 'public',
          bodyLimitBytes,
          responses: ok,
        }),
      ).toThrow('a body limit may only lower');
    }
  });

  it('puts the limit first, before the access guard', () => {
    const route = defineRoute({
      method: 'post',
      path: '/api/limit-test-guarded',
      access: { roles: ['admin'], ownership: none },
      bodyLimitBytes: 500,
      responses: ok,
    });
    expect((route as { middleware?: readonly unknown[] }).middleware).toHaveLength(2);
    expect('bodyLimitBytes' in route).toBe(false);
  });
});
