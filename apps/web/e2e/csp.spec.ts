// No CSP or Trusted Types violation anywhere a user goes (T0.7 plan R6, S4, S5): signing in, the
// lazy load of each role's code (dynamic import and module preload), the sheets, a role switch and
// the service worker's registration. A clean context: nothing is injected into the page.
import { expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { peopleStrings } from '../src/roles/admin/people/strings.ts';
import { mfaStrings } from '../src/roles/admin/sign-in/strings.ts';
import { adminStrings } from '../src/roles/admin/strings.ts';
import { type AccountKey, account, signIn } from './support/accounts.ts';
import {
  changePassword,
  enrolBoth,
  leaveCodes,
  readCodes,
  submitLogin,
  withAuthenticator,
} from './support/mfa.ts';
import { signOutThroughSheet } from './support/shell.ts';
import { watchViolations } from './support/violations.ts';

const shell = (page: Page) =>
  page.getByRole('navigation', { name: strings.shell.navigation }).first();

/** Signs in and waits for the role's code, which arrives as its own lazy chunk. */
async function enter(page: Page, key: AccountKey): Promise<void> {
  const layout = page.waitForResponse((response) =>
    /\/assets\/layout-[\w-]+\.js$/.test(response.url()),
  );
  await signIn(page, key);
  expect((await layout).status()).toBe(200);
  await expect(shell(page)).toBeVisible();
}

for (const key of ['student', 'parent', 'teacher'] as const) {
  test(`the ${key}'s code loads lazily without a violation`, async ({ page }) => {
    const violations = watchViolations(page);
    await enter(page, key);
    // The sheets load on first open, through another lazy chunk.
    await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('link', { name: strings.shell.notifications }).click();
    await expect(page.getByText(strings.shell.notificationsEmpty)).toBeVisible();
    expect(violations).toEqual([]);
  });
}

test('a role switch loads the other role’s code without a violation', async ({ page }) => {
  const violations = watchViolations(page);
  await enter(page, 'parentTeacher');
  const chip = page.getByRole('button', { name: new RegExp(strings.shell.changeRole) });
  const before = (await chip.getAttribute('aria-label')) ?? '';
  const target = before.startsWith(strings.roles.teacher) ? 'parent' : 'teacher';
  await chip.click();
  const reload = page.waitForEvent('load');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: strings.roles[target], exact: true })
    .click();
  await reload;
  await expect(shell(page)).toBeVisible();
  await expect(chip).toHaveAttribute('aria-label', new RegExp(`^${strings.roles[target]}`));
  expect(violations).toEqual([]);
});

test('the service worker registers under Trusted Types', async ({ page }) => {
  const violations = watchViolations(page);
  await page.goto('/login');
  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL;
  });
  expect(state).toMatch(/\/sw\.js$/);
  expect(violations).toEqual([]);
});

test('an admin’s second factor, notices and reset sheet run without a violation (T0.7b)', async ({
  page,
  context,
}) => {
  const violations = watchViolations(page);
  await withAuthenticator(context, page);
  // The verify step's code and the enrolment (the QR code, the passkey create) load lazily.
  const step = page.waitForResponse((response) =>
    /\/assets\/entry-[\w-]+\.js$/.test(response.url()),
  );
  await submitLogin(page, 'mfaC');
  expect((await step).status()).toBe(200);
  await enrolBoth(page);
  await readCodes(page);
  await leaveCodes(page);
  const password = await changePassword(page, account('mfaC').password);

  await page.getByRole('link', { name: strings.shell.notifications }).click();
  await expect(
    page.getByText(adminStrings.noticeTitles['mfa.enrolled'], { exact: true }),
  ).toBeVisible();
  // The people pages are their own lazy chunk, and a reload lands on the same person.
  await page.goto('/people');
  await page.getByRole('button', { name: peopleStrings.kinds.parents }).click();
  await page.getByRole('main').getByRole('link').first().click();
  await expect(page.getByText(strings.login.code, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(strings.login.code, { exact: true })).toBeVisible();
  // Adding someone: the choice, the form and the slip, whose printed sheets sit beside the app.
  await page.goto('/people');
  await page.getByRole('button', { name: peopleStrings.add, exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${peopleStrings.kind.parent}`) })
    .click();
  await page.getByLabel(peopleStrings.fullName).fill('ولي أمر للسياسة');
  await page.getByRole('button', { name: peopleStrings.genders.male, exact: true }).click();
  await page.getByRole('button', { name: peopleStrings.createAccount, exact: true }).click();
  await expect(page.getByText(peopleStrings.shownOnce)).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('[data-print-sheets] section')).toBeVisible();
  await expect(page.locator('main')).toBeHidden();
  await page.emulateMedia({ media: null });
  await shell(page).getByRole('link', { name: strings.tabs.settings }).click();
  await page.getByRole('button', { name: peopleStrings.leave, exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  // The sheet that manages an admin is its own lazy chunk; it is opened and closed, and resets nobody.
  const sheet = page.waitForResponse((response) =>
    /\/assets\/member-sheet-[\w-]+\.js$/.test(response.url()),
  );
  await page.getByRole('button', { name: adminStrings.manage }).first().click();
  expect((await sheet).status()).toBe(200);
  await page.getByRole('button', { name: adminStrings.reset, exact: true }).click();
  const confirm = page.getByRole('dialog', { name: adminStrings.reset });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: strings.shell.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);

  await signOutThroughSheet(page);
  await submitLogin(page, 'mfaC', password);
  await page.getByRole('button', { name: mfaStrings.passkeySignIn }).click();
  await expect(shell(page)).toBeVisible();
  expect(violations).toEqual([]);
});
