// The headers the browser actually receives (T0.7 plan R5, S10, D-101 item 9): the app's pages and
// files get public/_headers, the SPA fallback included, and the API keeps its own.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const HEADERS_FILE = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
const configured = (name: string): string => {
  const line = HEADERS_FILE.split('\n').find((entry) => entry.trim().startsWith(`${name}:`));
  if (line === undefined) throw new Error(`${name} is not in public/_headers`);
  return line.slice(line.indexOf(':') + 1).trim();
};

const SECURITY = {
  'content-security-policy': configured('Content-Security-Policy'),
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': configured('Permissions-Policy'),
};

test.describe('the app’s pages', () => {
  for (const path of ['/', '/login', '/some/unknown/route']) {
    test(`${path} gets every security header and is never stored`, async ({ request }) => {
      const response = await request.get(path, {
        headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      });
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers['content-type']).toMatch(/^text\/html/);
      expect(headers).toMatchObject({ ...SECURITY, 'cache-control': 'no-store' });
      expect(headers['content-security-policy']).toContain("require-trusted-types-for 'script'");
      expect(headers['content-security-policy']).not.toMatch(/unsafe-|https?:|data:/);
    });
  }
});

test.describe('the app’s files', () => {
  test('hashed files are kept for a year, under the same security headers', async ({ request }) => {
    const page = await (await request.get('/')).text();
    const script = /src="(\/assets\/index-[\w-]+\.js)"/.exec(page)?.[1];
    expect(script).toBeDefined();
    const response = await request.get(script as string);
    expect(response.status()).toBe(200);
    expect(response.headers()).toMatchObject({
      ...SECURITY,
      'content-type': expect.stringMatching(/javascript/),
      'cache-control': 'public, max-age=31536000, immutable',
    });
  });

  test('the worker and the manifest are checked on every load; icons for a day', async ({
    request,
  }) => {
    for (const path of ['/sw.js', '/manifest.webmanifest']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['cache-control'], path).toBe('no-cache');
    }
    const icon = await request.get('/icons/icon-192.png');
    expect(icon.headers()['cache-control']).toBe('public, max-age=86400');
  });

  // D-101 item 9: recorded so a change in the platform's answer is noticed. The client never keeps
  // this page as a script (the service worker refuses HTML for an asset).
  for (const [mode, dest] of [
    ['cors', 'script'],
    ['no-cors', 'font'],
  ] as const) {
    test(`a missing file fetched as a ${dest} gets the not-found page`, async ({ request }) => {
      const response = await request.get('/assets/missing-0000.js', {
        headers: { 'sec-fetch-mode': mode, 'sec-fetch-dest': dest },
      });
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toMatch(/^text\/html/);
    });
  }
});

test('the API keeps its own headers, with nothing stored', async ({ request }) => {
  const response = await request.get('/api/auth/me');
  expect(response.status()).toBe(401);
  const headers = response.headers();
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-powered-by']).toBeUndefined();
});
