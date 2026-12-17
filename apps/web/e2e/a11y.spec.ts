// Accessibility on every screen at every size (T0.7 plan P4.2, D-063): axe at WCAG 2.2 AA with no
// violation, every control at least 44×44, no sideways scroll at 320 px, and a keyboard-only path.
// axe is injected, so these run with the CSP bypassed (S5); csp.spec.ts proves the policy.
import { expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { type AccountKey, account, signIn } from './support/accounts.ts';
import { axeViolations, scrollsSideways, smallTargets } from './support/audit.ts';

const VIEWPORTS = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

async function expectAccessible(page: Page, screen: string): Promise<void> {
  expect(await axeViolations(page), `axe on ${screen}`).toEqual([]);
  expect(await smallTargets(page), `44×44 on ${screen}`).toEqual([]);
}

const navigation = (page: Page) =>
  page.getByRole('navigation', { name: strings.shell.navigation }).locator('visible=true').first();

/** Every page of the role's shell, then its account sheet. */
async function auditRole(page: Page, key: AccountKey): Promise<void> {
  await signIn(page, key);
  await expect(navigation(page)).toBeVisible();
  const links = navigation(page).getByRole('link');
  const count = await links.count();
  expect(count).toBeGreaterThan(1);
  for (let index = 0; index < count; index += 1) {
    const link = links.nth(index);
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expectAccessible(page, `${key} page ${(await link.getAttribute('href')) ?? index}`);
  }
  await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectAccessible(page, `${key} account sheet`);
  await page.keyboard.press('Escape');
}

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport, bypassCSP: true });

    test('the login screen, empty and after a failed sign-in', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
      await expectAccessible(page, 'login');
      await page.getByLabel(strings.login.code).fill('00000000');
      await page.getByLabel(strings.login.password, { exact: true }).fill('not the password');
      await page.getByRole('button', { name: strings.login.submit, exact: true }).click();
      await expect(page.getByRole('alert').first()).toBeVisible();
      await expectAccessible(page, 'login with an error');
    });

    test('the forced password change', async ({ page }) => {
      await signIn(page, 'forcedChange');
      await expect(page.getByRole('heading', { name: strings.passwordChange.title })).toBeVisible();
      await expectAccessible(page, 'forced change');
    });

    for (const key of ['student', 'parent', 'teacher'] as const) {
      test(`every ${key} page and the account sheet`, async ({ page }) => {
        await auditRole(page, key);
      });
    }

    test('the role sheet', async ({ page }) => {
      await signIn(page, 'parentTeacher');
      await page.getByRole('button', { name: new RegExp(strings.shell.changeRole) }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectAccessible(page, 'role sheet');
    });
  });
}

test.describe('at 320 px (reflow, WCAG 1.4.10)', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('nothing scrolls sideways', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
    expect(await scrollsSideways(page), 'login').toBe(false);
    await signIn(page, 'parentTeacher');
    await expect(navigation(page)).toBeVisible();
    expect(await scrollsSideways(page), 'home').toBe(false);
    await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await scrollsSideways(page), 'account sheet').toBe(false);
  });
});

test.describe('with the keyboard only', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('signs in, opens the account sheet and returns focus when it closes', async ({ page }) => {
    const { loginCode, password } = account('student');
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel(strings.login.code)).toBeFocused();
    await page.keyboard.type(loginCode);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel(strings.login.password, { exact: true })).toBeFocused();
    await page.keyboard.type(password);
    await page.keyboard.press('Enter');
    await expect(navigation(page)).toBeVisible();

    const accountButton = page.getByRole('button', { name: strings.shell.account, exact: true });
    for (let presses = 0; presses < 20; presses += 1) {
      if (await accountButton.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(accountButton).toBeFocused();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    // Focus moves in just after the sheet appears, so wait for it.
    await expect
      .poll(() => sheet.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(accountButton).toBeFocused();
  });
});
