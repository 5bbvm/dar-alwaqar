// A signed-in page is never shown again from the back/forward cache (T0.7 plan S8). Playwright
// starts Chrome with that cache turned off, so this file turns it back on. Chrome then refuses to
// keep the app's pages because their HTML is served `Cache-Control: no-store`: back always loads a
// fresh page, which checks the session. A browser that restores such a page anyway gets the
// second defence, a reload on `pageshow` with `persisted`, covered by the unit tests
// (src/app/browser.test.ts), since Chrome cannot be made to take that path.
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/accounts.ts';
import { loginHeading, navigation, signOutThroughSheet } from './support/shell.ts';

test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

/** Why Chrome did not restore the current page from the cache (Chrome's NotRestoredReasons). */
const notRestoredReasons = (page: Page) =>
  page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceEntry & {
      notRestoredReasons?: { reasons?: { reason: string }[] } | null;
    };
    return (entry.notRestoredReasons?.reasons ?? []).map(({ reason }) => reason);
  });

async function expectFreshLoginPage(page: Page): Promise<void> {
  await expect(loginHeading(page)).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  expect(await notRestoredReasons(page)).toContain('response-cache-control-no-store');
}

test('after signing out, back shows no signed-in page', async ({ page }) => {
  await signIn(page, 'signOut');
  await expect(navigation(page)).toBeVisible();
  await navigation(page).getByRole('link').nth(1).click();
  await signOutThroughSheet(page);
  expect(await page.evaluate(() => localStorage.getItem('dar.lastRole'))).toBeNull();
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  await page.goBack();
  await expectFreshLoginPage(page);
});

test('a page returned to after the session ended elsewhere checks the session again', async ({
  page,
  context,
}) => {
  await signIn(page, 'restored');
  await expect(navigation(page)).toBeVisible();
  await page.goto('/manifest.webmanifest');
  const ended = await context.request.post('/api/auth/logout', {
    headers: { origin: 'http://localhost:8787' },
  });
  expect(ended.ok()).toBe(true);
  await page.goBack();
  await expectFreshLoginPage(page);
});
