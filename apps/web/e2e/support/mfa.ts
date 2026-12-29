// The admin second factor as the end-to-end tests drive it (T0.7b): a CDP virtual authenticator,
// the login form of an admin (whose sign-in stays on /login while the step runs), the enrolment of
// both factors, the recovery codes, and the password change the seeded admins owe.
import { randomInt } from 'node:crypto';
import { type BrowserContext, expect, type Page } from '@playwright/test';
import { strings } from '../../src/platform/i18n/strings.ts';
import { mfaStrings } from '../../src/roles/admin/sign-in/strings.ts';
import { type AccountKey, account } from './accounts.ts';
import { navigation } from './shell.ts';
import { nextTotp } from './totp.ts';
import { withRequestTrail } from './trail.ts';

/** A platform authenticator with user verification, as a phone or laptop has (RP ID localhost). */
export async function withAuthenticator(context: BrowserContext, page: Page): Promise<void> {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** Submits the login form with the account's code and the given (or seeded) password. */
export async function submitLogin(page: Page, key: AccountKey, password?: string): Promise<void> {
  const seeded = account(key);
  await page.goto('/login');
  await page.getByLabel(strings.login.code).fill(seeded.loginCode);
  await page.getByLabel(strings.login.password, { exact: true }).fill(password ?? seeded.password);
  await page.getByRole('button', { name: strings.login.submit, exact: true }).click();
}

/** Reads the TOTP secret from the manual-key disclosure (shown in groups of four). */
export async function readSecret(page: Page): Promise<string> {
  const toggle = page.getByRole('button', { name: mfaStrings.manualToggle });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const secret = (
    (await page.locator('p[dir="ltr"] > span[aria-hidden="true"]').textContent()) ?? ''
  ).replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  return secret;
}

/** On the enrolment screen: registers a passkey, then the app; returns the app's secret. */
export async function enrolBoth(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: mfaStrings.enrolTitle })).toBeVisible();
  await page.getByRole('button', { name: mfaStrings.passkeyCreate }).click();
  await expect(page.getByText(mfaStrings.passkeyCreated)).toBeVisible();
  await expect(page.getByRole('img', { name: mfaStrings.qrLabel })).toBeVisible();
  const secret = await readSecret(page);
  await page.getByLabel(mfaStrings.appConfirmField).fill(await nextTotp(secret));
  await page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();
  await expect(page.getByRole('heading', { name: mfaStrings.codesTitle })).toBeVisible();
  return secret;
}

/** The ten recovery codes, exactly as shown: five groups of Crockford base32 (design 4.4). */
export async function readCodes(page: Page): Promise<string[]> {
  const codes = await page.locator('li span[dir="ltr"]').allTextContents();
  expect(codes).toHaveLength(10);
  for (const code of codes) {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{6}$/);
  }
  return codes;
}

/** Ticks «حفظت الرموز» and goes on: only now does the session reach the app. */
export async function leaveCodes(page: Page): Promise<void> {
  await page.getByLabel(mfaStrings.savedCodes).check();
  await page.getByRole('button', { name: mfaStrings.continue, exact: true }).click();
}

/** A synthetic password of letters only (no digit runs), new for each run. */
function newPassword(): string {
  const letters = 'abcdefghijkmnpqrstuvwxyz';
  return `synthetic ${Array.from({ length: 20 }, () => letters[randomInt(letters.length)]).join('')}`;
}

/** The password change the seeded admins owe; returns the new password. */
export async function changePassword(page: Page, current: string): Promise<string> {
  await expect(page.getByRole('heading', { name: strings.passwordChange.title })).toBeVisible();
  const password = newPassword();
  await page.getByLabel(strings.passwordChange.newPassword, { exact: true }).fill(password);
  await page.getByLabel(strings.passwordChange.confirm, { exact: true }).fill(password);
  const reauth = page.getByLabel(strings.passwordChange.reauthField, { exact: true });
  await withRequestTrail(page, async () => {
    await page.getByRole('button', { name: strings.passwordChange.submit }).click();
    await expect(navigation(page).or(reauth)).toBeVisible();
  });
  if (await reauth.isVisible()) {
    await reauth.fill(current);
    await page.getByRole('button', { name: strings.passwordChange.reauthSubmit }).click();
  }
  await expect(navigation(page)).toBeVisible();
  return password;
}
