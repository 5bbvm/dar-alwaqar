// The admin second-factor step end to end (T0.7b), on Chrome with a CDP virtual authenticator against
// the real API: the passkey ceremony, the QR code under the served CSP, the TOTP confirmation and
// the recovery codes. P2's smoke covers first enrolment; P4 extends this file to every flow.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { type AccountKey, account } from './support/accounts.ts';
import { nextTotp } from './support/totp.ts';

/** A platform authenticator with user verification, as a phone or laptop has (RP ID localhost). */
async function withAuthenticator(context: BrowserContext, page: Page): Promise<void> {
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

/** Submits the login form; an admin's sign-in stays on /login while the step runs. */
async function submitLogin(page: Page, key: AccountKey): Promise<void> {
  const { loginCode, password } = account(key);
  await page.goto('/login');
  await page.getByLabel(strings.login.code).fill(loginCode);
  await page.getByLabel(strings.login.password, { exact: true }).fill(password);
  await page.getByRole('button', { name: strings.login.submit, exact: true }).click();
}

test('an admin without the MFA grant is refused with its own message (M-GRANT)', async ({
  page,
}) => {
  await submitLogin(page, 'admin');
  await expect(page.getByText(strings.mfa.grantRequired)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('first sign-in enrols a passkey and the app, then shows the codes once (P2 smoke)', async ({
  page,
  context,
}) => {
  await withAuthenticator(context, page);
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|TrustedHTML|TrustedScript/i.test(message.text())) {
      violations.push(message.text());
    }
  });

  await submitLogin(page, 'mfaA');
  await expect(page.getByRole('heading', { name: strings.mfa.enrolTitle })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByRole('button', { name: strings.mfa.passkeyCreate }).click();
  await expect(page.getByRole('img', { name: strings.mfa.qrLabel })).toBeVisible();
  await expect(page.getByText(strings.mfa.passkeyCreated)).toBeVisible();

  await page.getByRole('button', { name: strings.mfa.manualToggle }).click();
  const secret = (
    (await page.locator('p[dir="ltr"] > span[aria-hidden="true"]').textContent()) ?? ''
  ).replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await page.getByLabel(strings.mfa.appConfirmField).fill(await nextTotp(secret));
  await page.getByRole('button', { name: strings.mfa.confirm, exact: true }).click();

  await expect(page.getByRole('heading', { name: strings.mfa.codesTitle })).toBeVisible();
  const codes = await page.locator('li span[dir="ltr"]').allTextContents();
  expect(codes).toHaveLength(10);
  // Shown exactly as sent: five groups of Crockford base32, 26 characters in all (design 4.4).
  for (const code of codes) {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{6}$/);
  }

  await page.getByLabel(strings.mfa.savedCodes).check();
  await page.getByRole('button', { name: strings.mfa.continue, exact: true }).click();
  // The seeded admin still owes the password change, as the bootstrap leaves the first admin.
  await expect(page.getByRole('heading', { name: strings.passwordChange.title })).toBeVisible();
  expect(violations).toEqual([]);
});
