// The web app's reports reach the real API (T0.8e, D-109): an unhandled rejection becomes one error
// report and the vitals library loads after the page and reports once on hide, both answered 204
// through the CSP, the CSRF check and the per-route body cap. No message ever leaves the page.
import { expect, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { watchViolations } from './support/violations.ts';

const MARKER = 'synthetic-e2e-marker';

test('an unhandled rejection is reported once, without its message', async ({ page }) => {
  const violations = watchViolations(page);
  await page.goto('/login');
  // The report names the screen family, which is `login` only once the login screen is up.
  await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
  const report = page.waitForRequest((request) => request.url().endsWith('/api/reports/error'));
  await page.evaluate((marker) => {
    void Promise.reject(new RangeError(marker));
  }, MARKER);
  const request = await report;
  expect(request.postDataJSON()).toEqual({
    kind: 'rejection',
    name: 'RangeError',
    area: 'login',
    release: expect.stringMatching(/^[A-Za-z0-9_-]{8}$/) as unknown,
  });
  expect(request.postData()).not.toContain(MARKER);
  expect((await request.response())?.status()).toBe(204);
  // The rejection itself surfaces as a page error; nothing else may (no CSP refusal of the report).
  expect(violations.filter((line) => !line.includes(MARKER))).toEqual([]);
});

test('the vitals are loaded after the page and reported once when it is hidden', async ({
  page,
}) => {
  const library = page.waitForResponse((response) =>
    /\/assets\/vitals-lib-[\w-]+\.js$/.test(response.url()),
  );
  await page.addInitScript(() => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (...args: Parameters<typeof add>) => {
      add(...args);
      if (args[0] === 'pagehide') Reflect.set(window, 'vitalsListening', true);
    };
  });
  await page.goto('/login');
  expect((await library).status()).toBe(200);
  // Hidden before the app listens, or before the first paint, the page has nothing to report. The app
  // adds its `pagehide` listener last, after the library's own observers, so this one hears of the
  // paint after them.
  await page.waitForFunction(() => Reflect.get(window, 'vitalsListening') === true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        new PerformanceObserver(() => setTimeout(resolve, 0)).observe({
          type: 'largest-contentful-paint',
          buffered: true,
        });
      }),
  );
  await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
  // Something to measure: a click gives an interaction, the paint gives LCP.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  const report = page.waitForRequest((request) => request.url().endsWith('/api/reports/vitals'));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const request = await report;
  const body = request.postDataJSON() as Record<string, unknown>;
  expect(body).toMatchObject({ area: 'login' });
  expect(body['lcpMs']).toEqual(expect.any(Number));
  expect(['phone', 'other']).toContain(body['device']);
  expect(
    Object.keys(body).every((key) =>
      ['area', 'device', 'lcpMs', 'inpMs', 'clsMilli'].includes(key),
    ),
  ).toBe(true);
  expect((await request.response())?.status()).toBe(204);
});
