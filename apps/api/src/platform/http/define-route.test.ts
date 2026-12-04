import { z } from '@hono/zod-openapi';
import { describe, expect, it } from 'vitest';
import { declaredRoutes, defineRoute, routeKey } from './define-route.ts';

const ok = { 200: { description: 'ok' } } as const;

describe('defineRoute', () => {
  it('registers public routes and adds the problem response to the contract', () => {
    const route = defineRoute({
      method: 'get',
      path: '/api/x-test',
      access: 'public',
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('get', '/api/x-test'))).toBe('public');
    expect(Object.keys(route.responses)).toEqual(['200', 'default']);
    expect('access' in route).toBe(false);
  });

  it('registers authenticated routes and gives them a guard', () => {
    defineRoute({
      method: 'get',
      path: '/api/y-test',
      access: 'authenticated',
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('get', '/api/y-test'))).toBe('authenticated');
  });

  it('refuses password-change and re-authentication guards on a public route', () => {
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/w-test',
        access: 'public',
        duringPasswordChange: true,
        responses: ok,
      }),
    ).toThrow(
      'GET /api/w-test: password-change and re-authentication guards need an authenticated route',
    );
    expect(() =>
      defineRoute({
        method: 'get',
        path: '/api/v-test',
        access: 'public',
        reauthWithinMs: 1000,
        responses: ok,
      }),
    ).toThrow('need an authenticated route');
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
