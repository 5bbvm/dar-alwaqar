// The web app's reports reach the real API (T0.8e, D-109): an unhandled rejection becomes one error
// report and the vitals library loads after the page and reports once on hide, both answered 204
// through the CSP, the CSRF check and the per-route body cap. No message ever leaves the page.
import { expect, test } from '@playwright/test';
import { watchViolations } from './support/violations.ts';

const MARKER = 'synthetic-e2e-marker';

test('an unhandled rejection is reported once, without its message', async ({ page }) => {
  const violations = watchViolations(page);
  await page.goto('/login');
  await page.waitForLoadState('load');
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
  await page.goto('/login');
  expect((await library).status()).toBe(200);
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
  expect(['phone', 'other']).toContain(body['device']);
  expect(
    Object.keys(body).every((key) =>
      ['area', 'device', 'lcpMs', 'inpMs', 'clsMilli'].includes(key),
    ),
  ).toBe(true);
  expect((await request.response())?.status()).toBe(204);
});
