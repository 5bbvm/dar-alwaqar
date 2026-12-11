// How the app recovers when a file of the current version cannot be had (D-101 item 9, plan S7):
// a role chunk that fails on a page without the service worker gets one reload, and once the worker
// controls the page it fetches role code past the HTTP cache, so a bad copy kept there is never
// used again.
import { expect, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { signIn } from './support/accounts.ts';

const LAYOUT = /\/assets\/layout-[\w-]+\.js$/;
const shell = strings.shell.navigation;

test.describe('a first visit, before the worker controls the page', () => {
  test.use({ serviceWorkers: 'block' });

  test('a role chunk that fails to load gets one reload, then the role loads', async ({ page }) => {
    let failed = 0;
    await page.route(LAYOUT, async (route) => {
      if (failed === 0) {
        failed += 1;
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });
    // Documents started after the failure: exactly one (the reload), never a loop.
    let afterFailure = 0;
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame() && failed === 1) {
        afterFailure += 1;
      }
    });
    await signIn(page, 'parent');
    await expect(page.getByRole('navigation', { name: shell }).first()).toBeVisible();
    await page.waitForTimeout(1_000); // room for a second reload, which must not come
    expect(failed).toBe(1);
    expect(afterFailure).toBe(1);
  });
});

test.describe('a page the worker controls', () => {
  test('fetches role code past the HTTP cache, and keeps it in its own cache', async ({
    page,
    context,
  }) => {
    await page.goto('/login');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

    const fromWorker: { url: string; headers: Record<string, string> }[] = [];
    context.on('request', (request) => {
      if (request.serviceWorker() !== null && LAYOUT.test(request.url())) {
        void request
          .allHeaders()
          .then((headers) => fromWorker.push({ url: request.url(), headers }));
      }
    });
    await signIn(page, 'parent');
    await expect(page.getByRole('navigation', { name: shell }).first()).toBeVisible();

    await expect.poll(() => fromWorker.length).toBeGreaterThan(0);
    // The worker bypasses the HTTP cache: Chrome marks such a request no-cache. The exact mode
    // (no-store, so nothing is written either) is asserted by the routing unit tests.
    expect(fromWorker[0]?.headers['cache-control']).toBe('no-cache');
    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const runtime = names.find((name) => name.startsWith('dar-runtime-'));
      if (runtime === undefined) return [];
      return (await (await caches.open(runtime)).keys()).map((request) => request.url);
    });
    expect(cached.some((url) => LAYOUT.test(url))).toBe(true);
  });
});
