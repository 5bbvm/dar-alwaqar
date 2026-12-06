// The second-factor step's cookie and route declaration (T0.5b, design §3.3). The guard's behaviour
// against a database is covered by the access matrix's pending mode and the mfa gate tests.
import { describe, expect, it } from 'vitest';
import { declaredRoutes, defineRoute, routeKey } from './define-route.ts';
import { clearedPendingCookie, PENDING_COOKIE, pendingCookie, requirePending } from './pending.ts';

const ok = { 200: { description: 'OK' } } as const;

describe('the pending cookie', () => {
  it('is __Host- prefixed, Secure, HttpOnly, SameSite=Strict, Path=/ and has no Domain', () => {
    const token = 'A'.repeat(43);
    expect(PENDING_COOKIE).toBe('__Host-mfa');
    expect(pendingCookie(token, 600)).toBe(
      `__Host-mfa=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600`,
    );
    expect(pendingCookie(token, 599.9)).toContain('Max-Age=599');
    expect(pendingCookie(token, -5)).toContain('Max-Age=0');
    expect(pendingCookie(token, 600)).not.toMatch(/Domain/i);
  });

  it('is cleared with the same attributes, so the browser matches it', () => {
    expect(clearedPendingCookie()).toBe(
      '__Host-mfa=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
    );
  });
});

describe('a pending route declaration', () => {
  it('is recorded with its purpose', () => {
    defineRoute({
      method: 'post',
      path: '/api/pending-enroll-test',
      access: { pending: 'enroll' },
      responses: ok,
    });
    expect(declaredRoutes().get(routeKey('post', '/api/pending-enroll-test'))).toEqual({
      access: 'pending',
      purpose: 'enroll',
    });
  });

  it('refuses an unknown purpose, and a purpose mixed with roles, at load time', () => {
    expect(() =>
      defineRoute({
        method: 'post',
        path: '/api/pending-unknown-test',
        // @ts-expect-error not a purpose
        access: { pending: 'session' },
        responses: ok,
      }),
    ).toThrow('a pending route names one purpose and nothing else');
    expect(() =>
      defineRoute({
        method: 'post',
        path: '/api/pending-mixed-test',
        access: { pending: 'verify', roles: ['admin'] } as unknown as { pending: 'verify' },
        responses: ok,
      }),
    ).toThrow('a pending route names one purpose and nothing else');
  });

  it('reaching a pending handler without the guard is a wiring bug', () => {
    expect(() => requirePending({ var: { pendingPrincipal: undefined } })).toThrow('not guarded');
  });
});
