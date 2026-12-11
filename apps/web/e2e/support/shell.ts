// The app's shell as the tests see it: the navigation, the login heading and signing out.
import { expect, type Page } from '@playwright/test';
import { strings } from '../../src/platform/i18n/strings.ts';

/** The visible navigation (the bottom bar on a phone, the side bar on a laptop). */
export const navigation = (page: Page) =>
  page.getByRole('navigation', { name: strings.shell.navigation }).locator('visible=true').first();

export const loginHeading = (page: Page) =>
  page.getByRole('heading', { name: strings.login.title });

/** Signs out through the account sheet and its confirmation, and waits for the login screen. */
export async function signOutThroughSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: strings.shell.signOut, exact: true }).click();
  await sheet.getByRole('button', { name: strings.shell.signOut, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(loginHeading(page)).toBeVisible();
}
