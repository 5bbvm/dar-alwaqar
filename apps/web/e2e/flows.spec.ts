// The flows that keep a session and its data where they belong (T0.7 plan R9, S8, S9, V7, V8, V10):
// what the browser keeps after signing in, a second tab (back and a restored page are in
// bfcache.spec.ts), admin code isolation, the update prompt and the install card. Each flow that changes
// state has its own seeded account, so no test depends on another's order.
import { readFileSync, writeFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { signIn } from './support/accounts.ts';
import { afterRestart } from './support/server.ts';
import { loginHeading, navigation, signOutThroughSheet } from './support/shell.ts';
import { handoverTrail } from './support/trail.ts';

/** Loads the login page, waits for the worker, and reloads so the worker controls the page. */
async function underWorker(page: Page): Promise<void> {
  await page.goto('/login');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test('the browser keeps no personal data, and the caches never hold the API (R9)', async ({
  page,
}) => {
  await underWorker(page);
  await signIn(page, 'parent');
  await expect(navigation(page)).toBeVisible();
  const kept = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return {
      local: Object.keys(localStorage).sort(),
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      cookies: document.cookie,
      cacheNames: await caches.keys(),
      urls,
    };
  });
  expect(kept.local.every((key) => key === 'dar.installDismissed' || key === 'dar.lastRole')).toBe(
    true,
  );
  expect(kept.local).toContain('dar.lastRole');
  expect(kept).toMatchObject({ session: 0, databases: 0, cookies: '' });
  expect(kept.cacheNames.every((name) => name.startsWith('dar-'))).toBe(true);
  for (const url of kept.urls) {
    const { origin, pathname } = new URL(url);
    expect(origin).toBe('http://localhost:8787');
    expect(pathname === '/' || pathname.startsWith('/assets/'), pathname).toBe(true);
  }
});

test('another tab follows a sign-out (S8)', async ({ page, context }) => {
  await signIn(page, 'twoTabs');
  await expect(navigation(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(navigation(other)).toBeVisible();
  const reloaded = other.waitForEvent('load');
  await signOutThroughSheet(page);
  await reloaded;
  await expect(loginHeading(other)).toBeVisible();
});

test('a parent never loads admin code, even after an admin role hint (S9)', async ({ page }) => {
  const modules = JSON.parse(
    readFileSync(new URL('../dist/.vite/modules.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const adminFiles = Object.entries(modules)
    .filter(([, ids]) => ids.some((id) => id.startsWith('src/roles/admin/')))
    .map(([file]) => `/${file}`);
  expect(adminFiles.length).toBeGreaterThan(0);
  // The admin sign-in step and the reset sheet are their own chunks, and admin code too (T0.7b).
  for (const lazy of ['src/roles/admin/sign-in/entry.tsx', 'src/roles/admin/reset-sheet.tsx']) {
    expect(
      Object.values(modules).some((ids) => ids.includes(lazy)),
      lazy,
    ).toBe(true);
  }

  const requested: string[] = [];
  // The whole context: a request the service worker makes counts too.
  page.context().on('request', (request) => requested.push(new URL(request.url()).pathname));
  await page.goto('/login');
  // A device an admin used: the hint must never be acted on for admin.
  await page.evaluate(() => localStorage.setItem('dar.lastRole', 'admin'));
  await page.reload();
  await signIn(page, 'isolation');
  await expect(navigation(page)).toBeVisible();
  const links = navigation(page).getByRole('link');
  for (let index = 0; index < (await links.count()); index += 1) await links.nth(index).click();
  await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(requested.filter((path) => adminFiles.includes(path))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('dar.lastRole'))).toBe('parent');
});

test.describe('a new version (V8)', () => {
  const worker = new URL('../dist/sw.js', import.meta.url);

  /** A deploy: writes the built worker, then waits out the server's restart. */
  const deploy = (source: string) => afterRestart(() => writeFileSync(worker, source));

  test('is announced, then takes over at the next in-app navigation', async ({ page }) => {
    const original = readFileSync(worker, 'utf8');
    // Where the page was when the new version took control: the handover must come before the
    // address changes, not after the time limit.
    await page.addInitScript(() => {
      navigator.serviceWorker?.addEventListener('controllerchange', () =>
        sessionStorage.setItem('e2e.tookOverAt', location.pathname),
      );
    });
    try {
      await underWorker(page);
      await signIn(page, 'student');
      await expect(navigation(page)).toBeVisible();
      // A deploy: the worker script changes byte for byte.
      await deploy(`${original}\n// e2e: a new version ${Date.now()}\n`);
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.ready).update();
      });
      await expect(page.getByText(strings.pwa.updateReady)).toBeVisible();
      // The link loads its page as a new document under the new version (D-101 item 10).
      const link = navigation(page).getByRole('link').nth(1);
      const target = await link.getAttribute('href');
      const before = new URL(page.url()).pathname;
      await page.evaluate(() => sessionStorage.removeItem('e2e.tookOverAt'));
      const printTrail = handoverTrail(page);
      const loaded = page.waitForEvent('load', { timeout: 15_000 });
      await link.click();
      try {
        await loaded;
      } catch (error) {
        await printTrail();
        throw error;
      }
      expect(new URL(page.url()).pathname).toBe(target);
      expect(await page.evaluate(() => sessionStorage.getItem('e2e.tookOverAt'))).toBe(before);
      await expect(navigation(page)).toBeVisible();
      await expect(page.getByText(strings.pwa.updateReady)).toHaveCount(0);
      expect(
        await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting === null),
      ).toBe(true);
    } finally {
      await deploy(original);
    }
  });
});

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const WHATSAPP = `${ANDROID} WhatsApp/2.24.1`;
const card = (page: Page) => page.getByRole('region', { name: strings.install.title });

test.describe('the install card on Android (V7, V10)', () => {
  test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 } });

  test('shows on the home page only, and stays closed once closed', async ({ page }) => {
    await page.goto('/login');
    await expect(card(page)).toHaveCount(0);
    await signIn(page, 'teacher');
    await expect(card(page)).toBeVisible();
    await navigation(page).getByRole('link').nth(1).click();
    await expect(card(page)).toHaveCount(0);
    await navigation(page).getByRole('link').first().click();
    await card(page).getByRole('button', { name: strings.install.close }).click();
    await expect(card(page)).toHaveCount(0);
    await page.reload();
    await expect(navigation(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });
});

async function collapsedOnLogin(context: BrowserContext, text: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/login');
  const region = card(page);
  await expect(region).toBeVisible();
  await expect(region.getByText(text)).toBeHidden();
  await region.getByText(strings.install.title).click();
  await expect(region.getByText(text)).toBeVisible();
}

test.describe('the install card on the login screen, collapsed (V7, D-101 item 8)', () => {
  test.describe('on iOS', () => {
    test.use({ userAgent: IPHONE, viewport: { width: 390, height: 844 } });
    test('gives the Share steps and the sign-in warning', async ({ context }) => {
      await collapsedOnLogin(context, strings.install.iosRelogin);
    });
  });

  test.describe('in an app’s built-in browser', () => {
    test.use({ userAgent: WHATSAPP, viewport: { width: 390, height: 844 } });
    test('asks to open the link in Safari or Chrome', async ({ context }) => {
      await collapsedOnLogin(context, strings.install.inApp);
    });
  });
});
