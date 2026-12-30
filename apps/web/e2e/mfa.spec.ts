// The admin second factor end to end (T0.7b plan P4), on Chrome with CDP virtual authenticators
// against the real API and a fresh database. The flows run in order, as each one builds on the
// state the last left: two admin personas, each with one context, page and authenticator for the
// whole run, so the passkey made in flow 1 serves flow 2. Every new screen is audited with axe at
// 360 and 1280 px (so these contexts bypass the CSP; csp.spec.ts runs an admin under it).
import { readFileSync } from 'node:fs';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { peopleStrings } from '../src/roles/admin/people/strings.ts';
import { mfaStrings } from '../src/roles/admin/sign-in/strings.ts';
import { adminStrings } from '../src/roles/admin/strings.ts';
import { account } from './support/accounts.ts';
import { axeViolations, scrollsSideways, smallTargets } from './support/audit.ts';
import {
  changePassword,
  enrolBoth,
  leaveCodes,
  readCodes,
  readSecret,
  submitLogin,
  withAuthenticator,
} from './support/mfa.ts';
import { loginHeading, navigation, signOutThroughSheet } from './support/shell.ts';
import { nextTotp, wrongTotp } from './support/totp.ts';

/** The seeded names (scripts/lib/e2e-seed.ts): synthetic, as everything in this repository. */
const NAME_A = 'حساب تجريبي 11';
const NAME_B = 'حساب تجريبي 12';
// A name as the screens isolate it in a sentence (platform/i18n/format.ts, which e2e may not import).
const isolate = (name: string): string => `\u2068${name}\u2069`;

interface Persona {
  readonly key: 'mfaA' | 'mfaB';
  readonly context: BrowserContext;
  readonly page: Page;
  password: string;
  secret: string;
  codes: string[];
}

async function persona(browser: Browser, key: Persona['key']): Promise<Persona> {
  const context = await browser.newContext({
    bypassCSP: true,
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  await withAuthenticator(context, page);
  return { key, context, page, password: account(key).password, secret: '', codes: [] };
}

/** axe at WCAG 2.2 AA and the 44×44 targets, at a phone's and a laptop's width (plan flow 8). */
async function audit(page: Page, screen: string): Promise<void> {
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: width === 360 ? 640 : 800 });
    expect(await axeViolations(page), `axe on ${screen} at ${width}`).toEqual([]);
    expect(await smallTargets(page), `44×44 on ${screen} at ${width}`).toEqual([]);
  }
}

const notice = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });

async function openNotices(page: Page): Promise<void> {
  await page.getByRole('link', { name: strings.shell.notifications }).click();
  await expect(page).toHaveURL(/\/inbox$/);
}

test('an admin without the MFA grant is refused with its own message (M-GRANT)', async ({
  page,
}) => {
  await submitLogin(page, 'admin');
  await expect(page.getByText(strings.errors.mfaGrantRequired)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test.describe
  .serial('the admin second factor (T0.7b flows 1–8)', () => {
    let a: Persona;
    let b: Persona;

    test.beforeAll(async ({ browser }) => {
      a = await persona(browser, 'mfaA');
      b = await persona(browser, 'mfaB');
    });

    test.afterAll(async () => {
      await a.context.close();
      await b.context.close();
    });

    test('1. first sign-in: enrolment, the codes once, the password, then the notices', async () => {
      const { page } = a;
      await submitLogin(page, a.key);
      await expect(page.getByRole('heading', { name: mfaStrings.enrolTitle })).toBeVisible();
      await expect(page).toHaveURL(/\/login$/);
      await audit(page, 'enrolment, passkey step');

      await page.getByRole('button', { name: mfaStrings.passkeyCreate }).click();
      await expect(page.getByRole('img', { name: mfaStrings.qrLabel })).toBeVisible();
      await expect(page.getByText(mfaStrings.passkeyCreated)).toBeVisible();
      a.secret = await readSecret(page);
      await audit(page, 'enrolment, app step');
      await page.getByLabel(mfaStrings.appConfirmField).fill(await nextTotp(a.secret));
      await page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();

      await expect(page.getByRole('heading', { name: mfaStrings.codesTitle })).toBeVisible();
      a.codes = await readCodes(page);
      await audit(page, 'recovery codes');
      // Still the step: no session reaches the app before «متابعة».
      await expect(page).toHaveURL(/\/login$/);
      await leaveCodes(page);
      a.password = await changePassword(page, a.password);

      await openNotices(page);
      const enrolled = notice(page, adminStrings.noticeTitles['mfa.enrolled']);
      await expect(enrolled).toBeVisible();
      await expect(
        enrolled.getByText(adminStrings.noticeAccount(isolate(adminStrings.you))),
      ).toBeVisible();
      await expect(page.getByText(strings.shell.newNotifications)).toBeAttached();
      await audit(page, 'notices');
      await page.getByRole('button', { name: adminStrings.markAllSeen }).click();
      await expect(page.getByText(adminStrings.noticesEmpty)).toBeVisible();
      await expect(page.getByText(strings.shell.newNotifications)).toHaveCount(0);
      await signOutThroughSheet(page);
    });

    test('2. signs in with the passkey', async () => {
      const { page } = a;
      await submitLogin(page, a.key, a.password);
      await expect(page.getByRole('heading', { name: mfaStrings.verifyTitle })).toBeVisible();
      await audit(page, 'verify');
      await page.getByRole('button', { name: mfaStrings.passkeySignIn }).click();
      await expect(navigation(page)).toBeVisible();
      await signOutThroughSheet(page);
    });

    test('2b. finds a parent by name, opens their page, and back keeps the list (T1.3a)', async () => {
      const { page } = a;
      await submitLogin(page, a.key, a.password);
      await page.getByRole('button', { name: mfaStrings.passkeySignIn }).click();
      await navigation(page).getByRole('link', { name: strings.tabs.people }).click();
      await expect(page.getByText(peopleStrings.empty.students)).toBeVisible();
      await page.getByRole('button', { name: peopleStrings.kinds.parents }).click();
      const people = page.getByRole('main').getByRole('link');
      await expect(people.first()).toBeVisible();
      await audit(page, 'the parents');
      const name = (await people.first().locator('bdi').textContent()) ?? '';
      await page.getByLabel(peopleStrings.search).fill(name);
      await expect(people).toHaveCount(1);
      await people.click();
      await expect(page).toHaveURL(/\/people\/[0-9a-f]{32}$/);
      await expect(page.getByRole('heading', { level: 1, name })).toBeFocused();
      await audit(page, 'a parent');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await scrollsSideways(page), 'a parent').toBe(false);
      await page.goBack();
      await expect(page.getByLabel(peopleStrings.search)).toHaveValue(name);
      await expect(people).toHaveCount(1);
      expect(await scrollsSideways(page), 'the parents').toBe(false);
      await page.setViewportSize({ width: 1280, height: 800 });
      await signOutThroughSheet(page);
    });

    test('3. an app-code sign-in is a notice for the other admin', async () => {
      // The second admin enrols first; their notices start from their own activation.
      await submitLogin(b.page, b.key);
      b.secret = await enrolBoth(b.page);
      b.codes = await readCodes(b.page);
      await leaveCodes(b.page);
      b.password = await changePassword(b.page, b.password);

      await submitLogin(a.page, a.key, a.password);
      await a.page.getByLabel(mfaStrings.appCode).fill(await nextTotp(a.secret));
      await a.page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();
      await expect(navigation(a.page)).toBeVisible();

      await openNotices(b.page);
      const login = notice(b.page, adminStrings.noticeTitles['mfa.login_totp']);
      await expect(login).toBeVisible();
      await expect(login.getByText(adminStrings.noticeAccount(isolate(NAME_A)))).toBeVisible();
      await signOutThroughSheet(a.page);
    });

    test('4. a wrong app code is cleared, then the right one signs in', async () => {
      const { page } = a;
      await submitLogin(page, a.key, a.password);
      const field = page.getByLabel(mfaStrings.appCode);
      await field.fill(wrongTotp(a.secret));
      await page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();
      await expect(page.getByText(mfaStrings.appCodeWrong)).toBeVisible();
      await expect(field).toHaveValue('');
      await field.fill(await nextTotp(a.secret));
      await page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();
      await expect(navigation(page)).toBeVisible();
      await signOutThroughSheet(page);
    });

    test('5. a recovery code opens enrolment again, with new codes', async () => {
      const { page } = a;
      await submitLogin(page, a.key, a.password);
      await page.getByRole('button', { name: mfaStrings.useRecoveryCode }).click();
      await expect(page.getByRole('heading', { name: mfaStrings.recoveryTitle })).toBeVisible();
      await audit(page, 'recovery code');
      await page.getByLabel(mfaStrings.recoveryField).fill(a.codes[0] ?? '');
      await page.getByRole('button', { name: mfaStrings.continue, exact: true }).click();
      a.secret = await enrolBoth(page);
      const codes = await readCodes(page);
      expect(codes.filter((code) => a.codes.includes(code))).toEqual([]);
      a.codes = codes;
      await leaveCodes(page);
      await expect(navigation(page)).toBeVisible();
    });

    test('6. a peer reset: the code once, then the other admin enrols with it', async () => {
      const { page } = a;
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: adminStrings.members })).toBeVisible();
      await audit(page, 'admin account security');
      await page
        .getByRole('listitem')
        .filter({ hasText: NAME_B })
        .getByRole('button', { name: adminStrings.manage })
        .click();
      await page.getByRole('button', { name: adminStrings.reset, exact: true }).click();
      const confirm = page.getByRole('dialog', { name: adminStrings.reset });
      await expect(confirm).toBeVisible();
      await audit(page, 'reset confirmation');
      // Right after a sign-in the session is fresh: no password is asked (plan item 5).
      await confirm.getByRole('button', { name: adminStrings.resetConfirm }).click();
      const result = page.getByRole('dialog', { name: adminStrings.resultTitle });
      await expect(result).toBeVisible();
      const code =
        (await result.locator('p[dir="ltr"] > span[aria-hidden="true"]').textContent()) ?? '';
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{6}$/);
      await audit(page, 'reset result');
      // Only «تم» closes it: Escape and back leave it in place.
      await page.keyboard.press('Escape');
      await expect(result).toBeVisible();
      // Twice, in real Chrome: the guard puts itself back each time (P3 review S4).
      for (const gesture of [1, 2]) {
        await page.goBack();
        await expect(result, `back ${gesture}`).toBeVisible();
        await expect(page).toHaveURL(/\/settings$/);
      }
      // The code stays on one line at 320 px, without a sideways scroll (design §5, review S3).
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await scrollsSideways(page)).toBe(false);
      await page.setViewportSize({ width: 1280, height: 800 });
      await result.getByRole('button', { name: adminStrings.done }).click();
      await expect(result).toHaveCount(0);
      await expect(page.getByText(code)).toHaveCount(0);

      // The other admin's session ended; with the password, the code is all that is offered.
      await b.page.reload();
      await expect(loginHeading(b.page)).toBeVisible();
      await submitLogin(b.page, b.key, b.password);
      await expect(b.page.getByRole('heading', { name: mfaStrings.enrolmentTitle })).toBeVisible();
      await b.page.getByLabel(mfaStrings.enrolmentField).fill(code);
      await b.page.getByRole('button', { name: mfaStrings.continue, exact: true }).click();
      b.secret = await enrolBoth(b.page);
      b.codes = await readCodes(b.page);
      await leaveCodes(b.page);
      await expect(navigation(b.page)).toBeVisible();
      await openNotices(b.page);
      const reset = notice(b.page, adminStrings.noticeTitles['mfa.reset_by_peer']);
      await expect(reset.getByText(adminStrings.noticeBy(isolate(NAME_A)))).toBeVisible();
      await expect(
        reset.getByText(adminStrings.noticeAccount(isolate(adminStrings.you))),
      ).toBeVisible();
      await expect(notice(b.page, adminStrings.enrolmentCodeUsed)).toBeVisible();
    });

    test('7. the backup: downloaded after the password, as a file, and every admin is told', async () => {
      const { page } = a;
      await page.goto('/settings');
      const section = page.getByRole('region', { name: adminStrings.backupsTitle });
      await expect(section.getByText(adminStrings.backupLatest)).toBeVisible();
      await expect(section.getByText(adminStrings.backupStale)).toHaveCount(0);
      await audit(page, 'backups');
      await section.getByRole('button', { name: adminStrings.backupDownload }).click();
      const sheet = page.getByRole('dialog', { name: adminStrings.backupDownload });
      await expect(sheet).toBeVisible();
      await audit(page, 'backup confirmation');
      const saving = page.waitForEvent('download');
      await sheet.getByRole('button', { name: adminStrings.backupDownload }).click();
      const file = await saving;
      expect(file.suggestedFilename()).toMatch(/^\d{4}-\d{2}-\d{2}T[\d-]{8}Z-[0-9a-f]{8}\.tar$/);
      // Made by the real jobs Worker for this run: the manifest, then only ciphertext.
      const bytes = readFileSync(await file.path());
      expect(bytes.subarray(0, 14).toString()).toBe('manifest.json\0');
      const part = bytes.indexOf('part-0001.age\0');
      expect(bytes.subarray(part + 512, part + 534).toString()).toBe('age-encryption.org/v1\n');
      expect(bytes.length % 512).toBe(0);
      expect(bytes.length).toBeGreaterThan(1_000);
      expect(bytes.includes(NAME_A)).toBe(false);
      await expect(sheet.getByText(adminStrings.backupReady)).toBeVisible();
      await audit(page, 'backup ready');
      await sheet.getByRole('button', { name: adminStrings.done }).click();
      // No cache of the service worker or the page kept it.
      const cached = await page.evaluate(async () => {
        const keys = await Promise.all(
          (await caches.keys()).map(async (name) => (await caches.open(name)).keys()),
        );
        return keys.flat().map((request) => new URL(request.url).pathname);
      });
      expect(cached.filter((path) => path.startsWith('/api/'))).toEqual([]);

      await b.page.reload();
      await openNotices(b.page);
      const told = notice(b.page, adminStrings.noticeTitles['backup.downloaded']);
      await expect(told.getByText(adminStrings.noticeAccount(isolate(NAME_A)))).toBeVisible();
    });

    test('8. a step that died returns to the login form with its own notice', async () => {
      const { page, context } = a;
      await signOutThroughSheet(page);
      await submitLogin(page, a.key, a.password);
      await expect(page.getByRole('heading', { name: mfaStrings.verifyTitle })).toBeVisible();
      // A lost step cookie: the server gives a missing, expired or used-up step the same answer.
      await context.clearCookies({ name: '__Host-mfa' });
      await page.getByLabel(mfaStrings.appCode).fill(wrongTotp(a.secret));
      await page.getByRole('button', { name: mfaStrings.confirm, exact: true }).click();
      await expect(loginHeading(page)).toBeVisible();
      await expect(page.getByText(mfaStrings.dead)).toBeVisible();
    });
  });
