// CSRF (S13, D-080): a state-changing request is accepted only from the app's own origin.
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { NO_DB_DEPS, TEST_APP_ORIGIN } from '../../testing/deps.ts';
import { testModule } from '../../testing/test-modules.ts';

const lines: string[] = [];
const app = createApp(NO_DB_DEPS, {
  extraModules: [testModule],
  logSink: (_l, line) => lines.push(line),
});

const post = (headers: Record<string, string>, path = '/api/test/echo'): Promise<Response> =>
  Promise.resolve(
    app.request(`${TEST_APP_ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ name: 'ok' }),
    }),
  );

async function expectRefused(response: Response): Promise<void> {
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'cross_origin_request', status: 403 });
}

describe('non-safe methods', () => {
  it('accepts the app origin, with or without Sec-Fetch-Site: same-origin', async () => {
    expect((await post({ Origin: TEST_APP_ORIGIN })).status).toBe(200);
    expect((await post({ Origin: TEST_APP_ORIGIN, 'Sec-Fetch-Site': 'same-origin' })).status).toBe(
      200,
    );
  });

  it.each([
    ['another origin', { Origin: 'https://evil.test' }],
    ['a sibling subdomain', { Origin: 'https://sub.app.test' }],
    ['the same host over http', { Origin: 'http://app.test' }],
    ['the same host on another port', { Origin: 'https://app.test:8443' }],
    ['a trailing slash', { Origin: `${TEST_APP_ORIGIN}/` }],
    ['the string null (a sandboxed or redirected request)', { Origin: 'null' }],
    ['an empty Origin', { Origin: '' }],
    [
      'the right origin but cross-site fetch metadata',
      { Origin: TEST_APP_ORIGIN, 'Sec-Fetch-Site': 'cross-site' },
    ],
    [
      'the right origin but same-site (not same-origin) metadata',
      { Origin: TEST_APP_ORIGIN, 'Sec-Fetch-Site': 'same-site' },
    ],
    ['the right origin but "none" metadata', { Origin: TEST_APP_ORIGIN, 'Sec-Fetch-Site': 'none' }],
  ])('refuses %s', async (_label, headers) => {
    await expectRefused(await post(headers));
  });

  it('accepts a request with no Origin only when the browser attests same-origin', async () => {
    expect((await post({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    await expectRefused(await post({}));
    await expectRefused(await post({ 'Sec-Fetch-Site': 'cross-site' }));
    await expectRefused(await post({ 'Sec-Fetch-Site': 'none' }));
  });

  it.each(['PUT', 'PATCH', 'DELETE'])(
    'checks %s too, including on a path with no route',
    async (method) => {
      const response = await app.request(`${TEST_APP_ORIGIN}/api/nothing-here`, {
        method,
        headers: { Origin: 'https://evil.test' },
      });
      await expectRefused(response);
    },
  );

  it('refuses before the body is read: a cross-origin request never reaches validation', async () => {
    const response = await app.request(`${TEST_APP_ORIGIN}/api/test/echo`, {
      method: 'POST',
      headers: { Origin: 'https://evil.test', 'Content-Type': 'application/json' },
      body: '{not json',
    });
    await expectRefused(response);
  });
});

describe('safe methods', () => {
  it('are never refused, whatever the origin', async () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const response = await app.request(`${TEST_APP_ORIGIN}/api/health`, {
        method,
        headers: { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' },
      });
      expect(response.status, method).not.toBe(403);
    }
  });
});
