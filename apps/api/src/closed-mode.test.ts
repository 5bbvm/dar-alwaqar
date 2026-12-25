// Closed mode (T0.8d, D-107): one fixed 503 for every API path, before anything else runs. The deps
// here throw on any database, hash or limiter use, so a 503 also proves that none was reached.
import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { NO_DB_DEPS, TEST_APP_ORIGIN, testConfig } from './testing/deps.ts';

const lines: string[] = [];
const app = createApp(
  { ...NO_DB_DEPS, config: testConfig({ serviceMode: 'closed' }) },
  { logSink: (_level, line) => lines.push(line) },
);
const COOKIES = `__Host-session=${'a'.repeat(43)}; __Host-mfa=${'b'.repeat(43)}`;

const call = (path: string, init: RequestInit = {}): Promise<Response> =>
  Promise.resolve(
    app.request(`${TEST_APP_ORIGIN}${path}`, {
      ...init,
      headers: { Origin: TEST_APP_ORIGIN, Cookie: COOKIES, ...(init.headers as object) },
    }),
  );

const routes = Object.entries(
  app.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 't', version: '0' } }).paths ?? {},
)
  .flatMap(([path, item]) => Object.keys(item as object).map((method) => [method, path] as const))
  .filter(([, path]) => path !== '/api/health');

async function expectClosed(response: Response): Promise<void> {
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ status: 503, code: 'service_unavailable' });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  // The cookies stay: the session rows decide, once the service opens again.
  expect(response.headers.getSetCookie()).toEqual([]);
}

describe('a closed service', () => {
  it('covers every registered route', () => {
    expect(routes.length).toBeGreaterThan(15);
  });

  it.each(routes)('%s %s answers 503 and reaches nothing', async (method, path) => {
    await expectClosed(await call(path, { method: method.toUpperCase() }));
  });

  // What the app answers when asked: deployed, only `/api/*` reaches it (`run_worker_first`).
  it.each([
    '/api/%61uth/me',
    '/api//auth/me',
    '/api/nope',
    '/api',
    '/api/health/',
    '/API/health',
    '/api/health/x',
  ])('%s answers 503', async (path) => {
    await expectClosed(await call(path));
  });

  it.each(['HEAD', 'OPTIONS', 'PUT'])('answers 503 to %s', async (method) => {
    for (const path of ['/api/auth/me', '/api/nope']) {
      expect((await call(path, { method })).status).toBe(503);
    }
  });

  it('answers the same to a cross-origin request and to an oversized body', async () => {
    const body = 'x'.repeat(2_000_000);
    const post = { method: 'POST', headers: { Origin: 'https://evil.example' } };
    await expectClosed(await call('/api/auth/login', post));
    await expectClosed(await call('/api/auth/login', { method: 'POST', body }));
  });

  it('keeps health open, and logs the refusals', async () => {
    // Its own refusal: the tests run in random order, so no other one can be relied on.
    lines.length = 0;
    expect((await call('/api/health')).status).toBe(200);
    await expectClosed(await call('/api/auth/me'));
    expect(lines.some((line) => line.includes('"status":503'))).toBe(true);
    expect(lines.some((line) => line.includes('request_failed'))).toBe(false);
  });
});
