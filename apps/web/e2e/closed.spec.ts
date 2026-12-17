// The closed service (T0.8d, D-107): the app says so instead of blaming the connection. The API's own
// closed mode is proven by apps/api/src/closed-mode.test.ts; here its answer is served to the app.
import { expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { axeViolations, scrollsSideways, smallTargets } from './support/audit.ts';

test.use({ serviceWorkers: 'block', bypassCSP: true });

const close = (page: Page): Promise<unknown> =>
  page.route(/\/api\//, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Service unavailable',
        status: 503,
        code: 'service_unavailable',
        requestId: 'a'.repeat(32),
      }),
    }),
  );

for (const [width, height] of [
  [360, 640],
  [1280, 800],
] as const) {
  test(`the app opens on the closed screen at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await close(page);
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: strings.errorScreen.closedTitle }),
    ).toBeVisible();
    await expect(page.getByText(strings.errorScreen.closedBody)).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);
    expect(await scrollsSideways(page)).toBe(false);
    await page.unroute(/\/api\//);
    await page.getByRole('button', { name: strings.errors.retry }).click();
    await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
  });
}

test('the login form says so when the service closes while it is open', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel(strings.login.code).fill('12345678');
  await page.getByLabel(strings.login.password, { exact: true }).fill('synthetic words');
  await close(page);
  await page.getByRole('button', { name: strings.login.submit, exact: true }).click();
  await expect(page.getByText(strings.errors.closed)).toBeVisible();
  await expect(page.getByLabel(strings.login.code)).toHaveValue('12345678');
});
