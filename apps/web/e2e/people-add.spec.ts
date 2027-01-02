// Adding people, their login slips, changing their accounts (T1.3a), the sections they teach (T1.2), the
// students in them (T1.4), the calendar (T2.1) and a teacher's attendance (T2.2), on Chrome against the real API: what only a real browser
// shows. Back, the browser's own question before a page goes, printing, and the temporary password opening
// the account it was printed for. One admin and one page for the whole run; axe needs the CSP
// bypassed, so csp.spec.ts makes a slip under it.
import { addDays } from '@dar-alwaqar/shared';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { evaluationStrings } from '../src/features/attendance/evaluation/strings.ts';
import { attendanceStrings } from '../src/features/attendance/strings.ts';
import { strings } from '../src/platform/i18n/strings.ts';
import { pastStrings } from '../src/roles/admin/attendance/strings.ts';
import { calendarStrings } from '../src/roles/admin/calendar/strings.ts';
import { enrollmentStrings } from '../src/roles/admin/enrollment/strings.ts';
import { homeStrings } from '../src/roles/admin/home/strings.ts';
import { memberStrings } from '../src/roles/admin/members/strings.ts';
import { peopleStrings } from '../src/roles/admin/people/strings.ts';
import { sectionStrings } from '../src/roles/admin/sections/strings.ts';
import { mfaStrings } from '../src/roles/admin/sign-in/strings.ts';
import { adminStrings } from '../src/roles/admin/strings.ts';
import { familyStrings, inboxStrings } from '../src/roles/parent/strings.ts';
import { sessionStrings } from '../src/roles/teacher/strings.ts';
import { account } from './support/accounts.ts';
import { axeViolations, scrollsSideways, smallTargets } from './support/audit.ts';
import { today, weekdayAndDay } from './support/days.ts';
import {
  changePassword,
  enrolBoth,
  leaveCodes,
  submitLogin,
  withAuthenticator,
} from './support/mfa.ts';
import { loginHeading, navigation } from './support/shell.ts';

const ADD_URL = /\/people\/new$/;

test.describe
  .serial('adding people (T1.3a)', () => {
    let context: BrowserContext;
    let page: Page;
    let adminPassword = '';
    /** The browser's own questions, answered with «leave»: a confirmed exit must bring none. */
    const asked: string[] = [];

    const people = () => navigation(page).getByRole('link', { name: strings.tabs.people });
    const settings = () => navigation(page).getByRole('link', { name: strings.tabs.settings });
    const dialog = () => page.getByRole('dialog');
    const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
    const passwordShown = () => page.getByRole('main').locator('dd.font-mono');

    async function openForm(kind: 'student' | 'parent' | 'teacher') {
      await press(peopleStrings.add);
      await dialog()
        .getByRole('button', { name: new RegExp(`^${peopleStrings.kind[kind]}`) })
        .click();
      await expect(page).toHaveURL(ADD_URL);
    }
    async function create(kind: 'parent' | 'teacher', name: string) {
      await openForm(kind);
      await page.getByLabel(peopleStrings.fullName).fill(name);
      await press(peopleStrings.genders.female);
      await press(peopleStrings.createAccount);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    }
    async function audit(screen: string, on = page) {
      for (const width of [360, 1280]) {
        await on.setViewportSize({ width, height: 800 });
        // A page is audited at its full height: at a scrolled one, axe measures a control that is halfway
        // under the top bar as too small. Under a sheet the page is hidden from axe.
        if ((await on.getByRole('dialog').count()) === 0) {
          const height = await on.evaluate(() => document.documentElement.scrollHeight);
          await on.setViewportSize({ width, height: Math.max(800, height) });
        }
        expect(await axeViolations(on), `axe on ${screen} at ${width}`).toEqual([]);
        expect(await smallTargets(on), `44×44 on ${screen} at ${width}`).toEqual([]);
      }
      await on.setViewportSize({ width: 320, height: 640 });
      expect(await scrollsSideways(on), screen).toBe(false);
      await on.setViewportSize({ width: 1280, height: 800 });
    }
    /** A question is a sheet that loads when it is asked for: the audit waits for it. */
    async function auditQuestion(screen: string, on = page) {
      await expect(on.getByRole('dialog')).toBeVisible();
      await audit(screen, on);
    }

    test.beforeAll(async ({ browser }) => {
      context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1280, height: 800 },
      });
      page = await context.newPage();
      page.on('dialog', (question) => {
        asked.push(question.type());
        void question.accept();
      });
      await withAuthenticator(context, page);
      await submitLogin(page, 'mfaD');
      await enrolBoth(page);
      await leaveCodes(page);
      adminPassword = await changePassword(page, account('mfaD').password);
      await people().click();
    });
    test.afterAll(() => context.close());

    test('1. back asks first, and holds again after staying', async () => {
      await create('parent', 'ولي أمر تجريبي 1');
      for (let time = 0; time < 2; time += 1) {
        await page.goBack();
        await expect(dialog().getByText(peopleStrings.leaveBody(1))).toBeVisible();
        await expect(page).toHaveURL(ADD_URL);
        await press(peopleStrings.backToSlips);
        await expect(dialog()).toHaveCount(0);
        await expect(passwordShown()).toBeVisible();
      }
      await audit('a slip');
      expect(asked).toEqual([]);
    });

    test('2. prints every waiting slip and nothing else, then lets the admin go', async () => {
      await create('teacher', 'معلم تجريبي 1');
      // From the form of a next person too, the way back leads to the slips.
      await openForm('parent');
      await page.goBack();
      await press(peopleStrings.backToSlips);
      await expect(passwordShown()).toBeVisible();
      await page.emulateMedia({ media: 'print' });
      const sheets = page.locator('[data-print-sheets] section');
      await expect(sheets).toHaveCount(2);
      for (const sheet of await sheets.all()) await expect(sheet).toBeVisible();
      await expect(sheets.first()).toContainText(peopleStrings.sheetEnd);
      await expect(page.locator('main')).toBeHidden();
      await expect(page.locator('header')).toBeHidden();
      await page.emulateMedia({ media: null });
      await expect(sheets.first()).toBeHidden();

      await expect(page.getByText(peopleStrings.unprinted(2))).toBeVisible();
      await press(peopleStrings.print);
      // A headless browser may print without the event a real one sends.
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await expect(page.getByText(peopleStrings.unprinted(2))).toHaveCount(0);
      // On paper: Back asks nothing and leaves, and nothing brings the passwords back on screen.
      await page.goBack();
      await expect(page).toHaveURL(/\/people$/);
      await expect(dialog()).toHaveCount(0);
      await settings().click();
      await expect(page).toHaveURL(/\/settings$/);
      expect(asked).toEqual([]);
    });

    test('3. a confirmed leave lands on its target and stays there', async () => {
      await people().click();
      await create('parent', 'ولي أمر تجريبي 2');
      // The two printed before the admin left went with that visit.
      await expect(page.locator('[data-print-sheets] section')).toHaveCount(1);
      await settings().click();
      await press(peopleStrings.leave);
      await expect(page).toHaveURL(/\/settings$/);
      await page.waitForTimeout(300);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.locator('[data-print-sheets]')).toHaveCount(0);
      expect(asked).toEqual([]);
    });

    test('4. a student is saved without a slip, and the same name is asked about', async () => {
      await people().click();
      await openForm('student');
      await audit('the form');
      await page.getByLabel(peopleStrings.fullName).fill('ولي أمر تجريبي 2');
      await press(peopleStrings.genders.male);
      await press(peopleStrings.saveStudent);
      await expect(page.getByRole('alert')).toContainText(peopleStrings.kind.parent);
      await audit('the same name');
      await page.getByLabel(peopleStrings.fullName).fill('طالب تجريبي 1');
      await press(peopleStrings.saveStudent);
      await expect(page).toHaveURL(/\/people$/);
      await page.waitForTimeout(300);
      await expect(page).toHaveURL(/\/people$/);
      await expect(page.getByRole('main').getByRole('link')).toHaveText([/^طالب تجريبي 1(?!\d)/]);
    });

    test('5. the printed code and password open the account', async ({ browser }) => {
      await create('parent', 'ولي أمر تجريبي 3');
      const password = (await passwordShown().textContent()) ?? '';
      const code = (await page.getByRole('main').locator('dd [aria-hidden]').textContent()) ?? '';
      const parent = await browser.newPage();
      await parent.goto('/login');
      await parent.getByLabel(strings.login.code).fill(code);
      await parent.getByLabel(strings.login.password, { exact: true }).fill(password);
      await parent.getByRole('button', { name: strings.login.submit, exact: true }).click();
      await expect(parent).toHaveURL(/\/password$/);
      await parent.close();
    });

    test('6. a confirmed role switch, then a confirmed sign-out, bring no second question', async () => {
      await page.getByRole('button', { name: strings.shell.changeRole }).click();
      await dialog().getByRole('button', { name: strings.roles.teacher }).click();
      await press(peopleStrings.leave);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
        strings.tabs.sessions,
      );
      expect(asked).toEqual([]);

      await page.getByRole('button', { name: strings.shell.changeRole }).click();
      await dialog().getByRole('button', { name: strings.roles.admin }).click();
      await people().click();
      await create('teacher', 'معلم تجريبي 2');
      await page.getByRole('button', { name: strings.shell.account, exact: true }).click();
      await dialog().getByRole('button', { name: strings.shell.signOut, exact: true }).click();
      await dialog().getByRole('button', { name: strings.shell.signOut, exact: true }).click();
      await press(peopleStrings.leave);
      await expect(page).toHaveURL(/\/login$/);
      await expect(loginHeading(page)).toBeVisible();
      expect(asked).toEqual([]);
    });

    test('7. the browser asks before a reload loses a slip, and the choice comes back', async () => {
      await submitLogin(page, 'mfaD', adminPassword);
      await page.getByRole('button', { name: mfaStrings.passkeySignIn }).click();
      await people().click();
      await create('parent', 'ولي أمر تجريبي 4');
      await page.reload();
      expect(asked).toEqual(['beforeunload']);
      await expect(
        dialog().getByRole('button', { name: peopleStrings.kind.student }),
      ).toBeVisible();
      await expect(page.locator('[data-print-sheets]')).toHaveCount(0);
      await press(strings.shell.cancel);
    });

    test('8. a new password ends the old one and its session, and opens the account', async ({
      browser,
    }) => {
      const name = 'ولي أمر تجريبي 5';
      await create('parent', name);
      const code = (await page.getByRole('main').locator('dd [aria-hidden]').textContent()) ?? '';
      const first = (await passwordShown().textContent()) ?? '';
      const parent = await browser.newPage();
      const signIn = async (password: string) => {
        await parent.goto('/login');
        await parent.getByLabel(strings.login.code).fill(code);
        await parent.getByLabel(strings.login.password, { exact: true }).fill(password);
        await parent.getByRole('button', { name: strings.login.submit, exact: true }).click();
      };
      await signIn(first);
      await expect(parent).toHaveURL(/\/password$/);
      const own = await changePassword(parent, first);
      await expect(parent).toHaveURL(/\/$/);

      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await people().click();
      await press(peopleStrings.kinds.parents);
      await page.getByRole('main').getByRole('link', { name }).click();
      await audit('a person');
      await press(peopleStrings.newPassword);
      await auditQuestion('the question');
      // The sign-in is recent, so the server would not ask: once, this test does.
      await page.route(
        '**/reset-password',
        (route) =>
          route.fulfill({
            status: 403,
            contentType: 'application/problem+json',
            body: JSON.stringify({
              status: 403,
              code: 'reauth_required',
              requestId: 'f'.repeat(32),
            }),
          }),
        { times: 1 },
      );
      await press(peopleStrings.resetConfirm);
      const field = dialog().getByLabel(adminStrings.currentPassword);
      await expect(field).toBeFocused();
      // Nor does the dialog take the focus back a frame later.
      await page.waitForTimeout(200);
      await expect(field).toBeFocused();
      await audit('the password step');
      await field.fill(adminPassword);
      // The try after the password fails once: the focus stays in the sheet, next to the retry.
      await page.route('**/reset-password', (route) => route.abort(), { times: 1 });
      await press(peopleStrings.resetConfirm);
      await expect(dialog().getByText(strings.errors.offline)).toBeVisible();
      await page.waitForTimeout(200);
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null),
      ).toBe(true);
      await press(peopleStrings.resetConfirm);
      await expect(page).toHaveURL(ADD_URL);
      const second = (await passwordShown().textContent()) ?? '';
      expect(second).not.toBe(first);

      await parent.reload();
      await expect(parent).toHaveURL(/\/login$/);
      await signIn(own);
      await expect(parent.getByText(strings.errors.invalidCredentials)).toBeVisible();
      await signIn(second);
      await expect(parent).toHaveURL(/\/password$/);
      await changePassword(parent, second);
      await expect(parent).toHaveURL(/\/$/);

      // The same person, disabled while signed in: out at once, and back only when enabled.
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await people().click();
      await page.getByRole('main').getByRole('link', { name }).click();
      await press(peopleStrings.disable);
      await dialog().getByRole('button', { name: peopleStrings.disable }).click();
      await expect(page.getByText(peopleStrings.disabled, { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name })).toBeFocused();
      await parent.reload();
      await expect(parent).toHaveURL(/\/login$/);
      await press(peopleStrings.enable);
      await dialog().getByRole('button', { name: peopleStrings.enable }).click();
      await expect(page.getByRole('button', { name: peopleStrings.disable })).toBeVisible();
      await parent.close();
    });

    test('9. a name and the roles change on the page', async () => {
      await press(peopleStrings.rename);
      await dialog().getByLabel(peopleStrings.fullName).fill('ولي أمر تجريبي 6');
      await audit('the name');
      await press(adminStrings.save);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('ولي أمر تجريبي 6');
      const role = (name: string) =>
        page.getByRole('main').getByRole('button', { name, exact: true });
      const { parent, teacher } = adminStrings.roleNames;
      await role(teacher).click();
      await dialog().getByRole('button', { name: peopleStrings.grant }).click();
      await expect(role(teacher)).toHaveAttribute('aria-pressed', 'true');
      await role(parent).click();
      await dialog().getByRole('button', { name: peopleStrings.revoke }).click();
      await expect(role(parent)).toHaveAttribute('aria-pressed', 'false');
      await role(teacher).click();
      await expect(page.getByRole('alert')).toHaveText(peopleStrings.lastRole);
      expect(asked).toEqual(['beforeunload']);
    });

    // Here because this admin is signed in already: a second factor is the slow part of every admin test.
    test('10. the center’s phone and link are saved as typed in Arabic digits, and stay', async () => {
      await settings().click();
      const phone = page.getByLabel(adminStrings.settingsFields.contactPhone);
      const link = page.getByLabel(adminStrings.centerLink);
      await phone.fill('06 555 0100');
      await link.fill('http://example.com/group');
      await press(adminStrings.save);
      await expect(page.getByText(adminStrings.linkInvalid)).toBeVisible();
      await audit('the settings');
      await phone.fill('٠٠٩٦٢ ٦ ٥٥٥ ٠١٠٠');
      await link.fill('https://example.com/group');
      await press(adminStrings.save);
      await expect(phone).toHaveValue('+96265550100');
      await page.reload();
      await expect(phone).toHaveValue('+96265550100');
      await expect(link).toHaveValue('https://example.com/group');
    });

    /** The parent of test 11, who reads their inbox in test 18. */
    const family = { parent: 'ولي أمر تجريبي 7', code: '', password: '' };

    test('11. a parent is linked to a new child, unlinked, and linked again', async () => {
      const { parent } = family;
      const child = 'طالب تجريبي 7';
      const main = page.getByRole('main');
      await people().click();
      await create('parent', parent);
      family.code = (await main.locator('dd [aria-hidden]').textContent()) ?? '';
      family.password = (await passwordShown().textContent()) ?? '';
      await press(peopleStrings.addChild);
      await page.getByLabel(peopleStrings.fullName).fill(child);
      await press(peopleStrings.genders.male);
      await expect(main.getByText(parent)).toBeVisible();
      await audit('a new student with a parent');
      await press(peopleStrings.saveStudent);
      await expect(dialog().getByText(parent)).toBeVisible();
      await auditQuestion('the question before saving');
      await dialog().getByRole('button', { name: adminStrings.save, exact: true }).click();
      // The parent's slip is still unprinted, so the admin is back at it.
      await expect(passwordShown()).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

      await people().click();
      await press(peopleStrings.kinds.parents);
      await expect(main.getByRole('link', { name: parent })).toContainText(child);
      await main.getByRole('link', { name: parent }).click();
      await expect(page.getByRole('heading', { level: 1, name: parent })).toBeVisible();
      await main.getByRole('link', { name: child }).click();
      await expect(page.getByRole('heading', { level: 1, name: child })).toBeVisible();
      await audit('a student with a parent');

      await main.getByRole('button', { name: parent }).click();
      await expect(dialog().getByText(parent)).toBeVisible();
      await auditQuestion('the question before unlinking');
      await dialog().getByRole('button', { name: peopleStrings.unlink, exact: true }).click();
      await expect(dialog()).toHaveCount(0);
      await expect(main.getByRole('link', { name: parent })).toHaveCount(0);

      await press(peopleStrings.linkParent);
      await dialog().getByLabel(peopleStrings.search).fill(parent);
      await expect(dialog().getByRole('button', { name: parent })).toBeVisible();
      await audit('the choice of a parent');
      await dialog().getByRole('button', { name: parent }).click();
      await expect(dialog().getByText(child)).toBeVisible();
      await auditQuestion('the question before linking');
      await dialog().getByRole('button', { name: peopleStrings.linkConfirm, exact: true }).click();
      await expect(main.getByRole('link', { name: parent })).toBeVisible();
    });

    /** Types a login code and a password on another device. */
    const signInAs = async (other: Page, code: string, password: string) => {
      await other.goto('/login');
      await other.getByLabel(strings.login.code).fill(code);
      await other.getByLabel(strings.login.password, { exact: true }).fill(password);
      await other.getByRole('button', { name: strings.login.submit, exact: true }).click();
    };
    const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
    const manage = (name: string) =>
      row(name).getByRole('button', { name: adminStrings.manage }).click();

    test('12. a new admin goes from the slip and the setup code to the app', async ({
      browser,
    }) => {
      const name = 'عضو إدارة تجريبي 1';
      await settings().click();
      await audit('the settings with the admins');
      await press(adminStrings.addMember);
      await expect(dialog().getByText(memberStrings.warning)).toBeVisible();
      await audit('a new admin');
      await dialog().getByLabel(peopleStrings.fullName).fill(name);
      await press(peopleStrings.genders.female);
      await press(memberStrings.add);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await audit('the slip of an admin');
      const main = page.getByRole('main');
      const code = (await main.locator('dd [aria-hidden]').textContent()) ?? '';
      const [password = '', setup = ''] = await main.locator('dd.font-mono').allTextContents();
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await press(adminStrings.done);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(row(name)).toContainText(adminStrings.secondFactorMissing);
      await manage(name);
      await expect(dialog().getByRole('button', { name: memberStrings.reissue })).toBeVisible();
      await audit('what can be done about an admin');
      await page.keyboard.press('Escape');

      const device = await browser.newContext({ bypassCSP: true });
      const other = await device.newPage();
      await withAuthenticator(device, other);
      await signInAs(other, code, password);
      await expect(other.getByRole('heading', { name: mfaStrings.enrolmentTitle })).toBeVisible();
      await other.getByLabel(mfaStrings.enrolmentField).fill(setup);
      await other.getByRole('button', { name: mfaStrings.continue, exact: true }).click();
      await enrolBoth(other);
      await leaveCodes(other);
      await changePassword(other, password);
      await expect(navigation(other)).toBeVisible();

      await page.reload();
      await expect(row(name)).toContainText(adminStrings.secondFactorOn);
      await manage(name);
      await press(peopleStrings.disable);
      await auditQuestion('the question before disabling an admin');
      await press(peopleStrings.disable);
      await expect(row(name)).toContainText(adminStrings.memberDisabled);
      await other.reload();
      await expect(loginHeading(other)).toBeVisible();
      await device.close();
    });

    test('13. a teacher becomes an admin with a code, and stops being one', async ({ browser }) => {
      const name = 'معلم تجريبي 9';
      await people().click();
      await create('teacher', name);
      const code = (await page.getByRole('main').locator('dd [aria-hidden]').textContent()) ?? '';
      const first = (await passwordShown().textContent()) ?? '';
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      const other = await browser.newPage();
      await signInAs(other, code, first);
      const own = await changePassword(other, first);

      // From the page of the printed slip, which Back leaves without a question.
      await press(peopleStrings.add);
      await dialog().getByRole('button', { name: adminStrings.roleNames.admin }).click();
      await press(memberStrings.ways.existing);
      await dialog().getByLabel(peopleStrings.search).fill(name);
      await expect(dialog().getByRole('button', { name })).toBeVisible();
      await audit('the choice of an account');
      await dialog().getByRole('button', { name }).click();
      await expect(dialog().getByText(memberStrings.sessionsEnd)).toBeVisible();
      await auditQuestion('the question before making someone an admin');
      await press(memberStrings.add);
      const shown = page.getByRole('dialog', { name: adminStrings.resultTitle });
      await expect(shown).toBeVisible();
      // Twice: the code is held again each time, and only «تم» ends it.
      for (let time = 0; time < 2; time += 1) {
        await page.goBack();
        await expect(shown).toBeVisible();
        await expect(page).toHaveURL(ADD_URL);
      }
      await press(adminStrings.done);
      await expect(dialog()).toHaveCount(0);
      await expect(page).toHaveURL(ADD_URL);
      await page.goBack();
      await expect(page).toHaveURL(/\/people$/);
      await settings().click();
      await expect(row(name)).toContainText(adminStrings.secondFactorMissing);
      // The password alone opens nothing now.
      await signInAs(other, code, own);
      await expect(other.getByRole('heading', { name: mfaStrings.enrolmentTitle })).toBeVisible();

      await manage(name);
      await press(memberStrings.removeFromAdmins);
      await expect(dialog().getByText(memberStrings.removeBody)).toBeVisible();
      await auditQuestion('the question before removing an admin');
      await press(memberStrings.remove);
      await expect(row(name)).toHaveCount(0);
      await signInAs(other, code, own);
      await expect(navigation(other)).toBeVisible();
      await other.close();
    });

    test('14. a section gets its times and a teacher, warns of a clash, and is archived', async () => {
      test.slow(); // Every sheet is audited at three widths.
      const [first, second] = ['شعبة تجريبية 1', 'شعبة تجريبية 2'];
      const teacher = 'معلم تجريبي 10';
      const main = page.getByRole('main');
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const days = sectionStrings.days;
      const field = (label: string) => dialog().getByLabel(label, { exact: true });
      const addSection = async (open: string, name: string) => {
        await press(open);
        await field(sectionStrings.name).fill(name);
        await button(sectionStrings.genders.male).click();
        await audit('a new section');
        await button(sectionStrings.create).click();
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      };
      const setTimes = async (chosen: readonly number[], starts: string, ends: string) => {
        await press(sectionStrings.setTimes);
        for (const day of chosen) await button(days[day] ?? '').click();
        await field(sectionStrings.from).fill(starts);
        await field(sectionStrings.to).fill(ends);
        await audit('the times of a section');
        await button(sectionStrings.saveTimes).click();
      };
      const chooseTeacher = async () => {
        await press(sectionStrings.assign);
        await expect(dialog().getByRole('button', { name: teacher })).toBeVisible();
        await audit('the choice of a teacher');
        await dialog().getByRole('button', { name: teacher }).click();
        await expect(dialog().getByText(sectionStrings.assignBody)).toBeVisible();
        await auditQuestion('the question before assigning a teacher');
        await button(sectionStrings.assignConfirm).click();
      };

      await people().click();
      await create('teacher', teacher);
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await expect(main.getByText(sectionStrings.empty)).toBeVisible();
      await audit('no sections');
      await addSection(sectionStrings.addSection, first);
      await audit('a section without times');
      await setTimes([0, 1, 3], '16:00', '17:30');
      await expect(main.getByText('16:00 إلى 17:30')).toBeVisible();
      await chooseTeacher();
      await expect(main.getByRole('link', { name: teacher })).toBeVisible();
      await audit('a section');

      await page.goBack();
      await addSection(sectionStrings.add, second);
      await setTimes([1], '17:00', '18:00');
      await chooseTeacher();
      await expect(dialog().getByRole('alert')).toContainText(first);
      await audit('a clash');
      await button(sectionStrings.assignAnyway).click();
      await expect(main.getByRole('link', { name: teacher })).toBeVisible();

      await main.getByRole('button', { name: sectionStrings.remove }).click();
      await auditQuestion('the question before removing a teacher');
      await button(sectionStrings.remove).click();
      await expect(main.getByText(sectionStrings.noTeacher)).toBeVisible();
      await page.goBack();
      await expect(row(second)).toContainText(sectionStrings.needsTeacher);
      await audit('the sections');

      await main.getByRole('link', { name: second }).click();
      await press(sectionStrings.archive);
      await auditQuestion('the question before archiving a section');
      await button(sectionStrings.archiveConfirm).click();
      await expect(main.getByText(sectionStrings.archived, { exact: true })).toBeVisible();
      await expect(main.getByRole('button')).toHaveCount(0);
      await audit('an archived section');
      await page.goBack();
      await expect(row(second)).toHaveCount(0);
      await main.getByRole('link', { name: sectionStrings.archivedCount(1) }).click();
      await expect(row(second)).toBeVisible();
      await audit('the archived sections');
    });

    test('15. a student joins a section, is transferred and leaves, and keeps it from being archived', async () => {
      test.slow(); // Every sheet is audited at three widths.
      const [first, third] = ['شعبة تجريبية 1', 'شعبة تجريبية 3'];
      const [one, two] = ['طالب تجريبي 21', 'طالب تجريبي 22'];
      const main = page.getByRole('main');
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const chooseSection = (label: string, name: string) =>
        dialog().getByLabel(label, { exact: true }).selectOption({ label: name });
      const newStudent = async (name: string) => {
        await openForm('student');
        await page.getByLabel(peopleStrings.fullName).fill(name);
        await press(peopleStrings.genders.male);
      };

      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await press(sectionStrings.add);
      await dialog().getByLabel(sectionStrings.name, { exact: true }).fill(third);
      await button(sectionStrings.genders.male).click();
      await button(sectionStrings.create).click();
      await expect(page.getByRole('heading', { level: 1, name: third })).toBeVisible();

      await people().click();
      await newStudent(one);
      await page.getByLabel(enrollmentStrings.name, { exact: true }).selectOption({ label: first });
      await expect(page.getByLabel(enrollmentStrings.from)).not.toHaveValue('');
      await audit('a new student with a section');
      await press(peopleStrings.saveStudent);
      await expect(row(one)).toContainText(first);
      await newStudent(two);
      await press(peopleStrings.saveStudent);
      await expect(row(two)).toContainText(enrollmentStrings.needsSection);
      await press(enrollmentStrings.none);
      await expect(row(one)).toHaveCount(0);
      await expect(row(two)).toBeVisible();
      await audit('the students without a section');

      await main.getByRole('link', { name: two }).click();
      await audit('a student without a section');
      await press(enrollmentStrings.enroll);
      await chooseSection(enrollmentStrings.section, third);
      await audit('enrolling');
      await button(enrollmentStrings.enrollConfirm).click();
      await expect(main.getByText(third)).toBeVisible();

      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await expect(row(first)).toContainText(enrollmentStrings.students(1));
      await audit('the sections with their students');
      await main.getByRole('link', { name: first }).click();
      await press(sectionStrings.archive);
      await expect(main.getByText(enrollmentStrings.inUse(1))).toBeVisible();
      await audit('a section with a student');
      await main.getByRole('link', { name: one }).click();

      await press(enrollmentStrings.transfer);
      await chooseSection(enrollmentStrings.to, third);
      await audit('transferring');
      await button(enrollmentStrings.transfer).click();
      await expect(main.getByText(third)).toBeVisible();
      await expect(main.getByText(first)).toBeVisible();
      await audit('a student transferred from tomorrow');
      await press(enrollmentStrings.end);
      await auditQuestion('the question before ending');
      await button(enrollmentStrings.endConfirm).click();
      await expect(main.getByText(enrollmentStrings.againTomorrow)).toBeVisible();
      await audit('a student on the last day');
    });

    test('16. the center closes for days, and a section gets, loses and regains sessions', async () => {
      test.slow(); // Every sheet is audited at three widths.
      const first = 'شعبة تجريبية 1';
      const closure = 'عطلة تجريبية';
      const main = page.getByRole('main');
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const field = (label: string) => dialog().getByLabel(label, { exact: true });
      const day = (ahead: number) => addDays(today(), ahead);
      const sections = () => navigation(page).getByRole('link', { name: strings.tabs.sections });

      await sections().click();
      await main.getByRole('link', { name: sectionStrings.closures }).click();
      await expect(main.getByText(calendarStrings.noClosures)).toBeVisible();
      await audit('no closures');
      await press(calendarStrings.add);
      await field(calendarStrings.label).fill(closure);
      await field(calendarStrings.from).fill(day(30));
      await field(calendarStrings.to).fill(day(33));
      await audit('a new closure');
      await button(calendarStrings.add).click();
      await expect(row(closure)).toBeVisible();
      await press(calendarStrings.add);
      await field(calendarStrings.label).fill(closure);
      await field(calendarStrings.from).fill(day(33));
      await field(calendarStrings.to).fill(day(33));
      await button(calendarStrings.add).click();
      await expect(dialog().getByText(calendarStrings.closureOverlap)).toBeVisible();
      await audit('a closure over another one');
      await button(strings.shell.cancel).click();
      await audit('the closures');

      await sections().click();
      await main.getByRole('link', { name: first }).click();
      const addExtra = async (heldOn: string) => {
        await press(calendarStrings.extra);
        await field(calendarStrings.date).fill(heldOn);
        await field(sectionStrings.from).fill('10:00');
        await field(sectionStrings.to).fill('11:30');
      };
      await addExtra(day(31));
      await button(calendarStrings.add).click();
      await expect(dialog().getByText(calendarStrings.closed)).toBeVisible();
      await field(calendarStrings.date).fill(day(8));
      await audit('an extra session');
      await button(calendarStrings.add).click();
      const extra = main.getByRole('listitem').filter({ hasText: weekdayAndDay(day(8)) });
      await expect(extra).toContainText(calendarStrings.extra);
      await audit('a section with an extra session');
      await extra.getByRole('button').click();
      await auditQuestion('the question before cancelling a session');
      await button(calendarStrings.cancel).click();
      await expect(extra).toContainText(calendarStrings.cancelled);
      await extra.getByRole('button').click();
      await auditQuestion('the question before undoing it');
      await button(calendarStrings.undo).click();
      await expect(extra).not.toContainText(calendarStrings.cancelled);

      // A session of the weekly schedule is cancelled on pages that come later (T2.2, T2.3).
      const monday = [7, 8, 9, 10, 11, 12, 13]
        .map(day)
        .find((one) => new Date(one).getUTCDay() === 1) as string;
      const answered = await page.evaluate(async (heldOn) => {
        const sectionId = location.pathname.split('/').at(-1);
        const response = await fetch('/api/admin/class-sessions/cancel', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sectionId, heldOn, startsMinute: 960 }),
        });
        return response.status;
      }, monday);
      expect(answered).toBe(204);
      await sections().click();
      await main.getByRole('link', { name: first }).click();
      const cancelled = main.getByRole('listitem').filter({ hasText: weekdayAndDay(monday) });
      await expect(cancelled.filter({ hasText: calendarStrings.cancelled })).toBeVisible();
      await audit('a section with a cancelled session');
      await press(sectionStrings.editTimes);
      await field(sectionStrings.from).fill('17:00');
      await field(sectionStrings.to).fill('18:30');
      await button(sectionStrings.saveTimes).click();
      await expect(dialog().getByText(weekdayAndDay(monday))).toBeVisible();
      await auditQuestion('the question about a void cancellation');
      await button(sectionStrings.saveTimes).click();
      await expect(dialog()).toHaveCount(0);
      await expect(cancelled.filter({ hasText: calendarStrings.cancelled })).toHaveCount(0);

      await sections().click();
      await main.getByRole('link', { name: sectionStrings.closures }).click();
      await row(closure).getByRole('button').click();
      await auditQuestion('the question before removing a closure');
      await button(calendarStrings.remove).click();
      await expect(main.getByText(calendarStrings.noClosures)).toBeVisible();
    });

    test('17. the home counts the center, opens the students in no section, and shows today', async () => {
      const first = 'شعبة تجريبية 1';
      const waiting = 'طالب تجريبي 23';
      const main = page.getByRole('main');
      const home = () => navigation(page).getByRole('link', { name: strings.tabs.home });
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const field = (label: string) => dialog().getByLabel(label, { exact: true });

      await people().click();
      await openForm('student');
      await page.getByLabel(peopleStrings.fullName).fill(waiting);
      await press(peopleStrings.genders.male);
      await press(peopleStrings.saveStudent);
      await expect(row(waiting)).toBeVisible();

      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await main.getByRole('link', { name: first }).click();
      await press(calendarStrings.extra);
      await field(calendarStrings.date).fill(today());
      await field(sectionStrings.from).fill('00:10');
      await field(sectionStrings.to).fill('00:20');
      await button(calendarStrings.add).click();
      await expect(dialog()).toHaveCount(0);

      await home().click();
      // Two hours after its end the same session is also in the list of missing attendance.
      const session = main
        .getByRole('region', { name: homeStrings.today })
        .getByRole('listitem')
        .filter({ hasText: '00:10' });
      await expect(session).toContainText(first);
      await audit('the home');

      await main.getByRole('link', { name: homeStrings.showWithoutSection }).click();
      await expect(row(waiting)).toBeVisible();
      await expect(
        main.getByRole('button', { name: enrollmentStrings.none, exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
      await home().click();
      await session.getByRole('link').click();
      await expect(page.getByRole('heading', { level: 1, name: first })).toBeVisible();
    });

    test('18. a teacher takes the attendance: nothing chosen is lost, and it is sent once', async ({
      browser,
    }) => {
      test.slow(); // Every screen is audited at three widths.
      const [section, teacherName] = ['شعبة تجريبية 4', 'معلم تجريبي 11'];
      const students = ['طالب تجريبي 41', 'طالب تجريبي 42', 'طالب تجريبي 43'];
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const field = (label: string) => dialog().getByLabel(label, { exact: true });

      // The admin's part: the section, its students and a session that began at midnight.
      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await press(sectionStrings.add);
      await field(sectionStrings.name).fill(section);
      await button(sectionStrings.genders.male).click();
      await button(sectionStrings.create).click();
      await expect(page.getByRole('heading', { level: 1, name: section })).toBeVisible();
      await people().click();
      for (const name of students) {
        await openForm('student');
        await page.getByLabel(peopleStrings.fullName).fill(name);
        await press(peopleStrings.genders.male);
        await page
          .getByLabel(enrollmentStrings.name, { exact: true })
          .selectOption({ label: section });
        await press(peopleStrings.saveStudent);
        await expect(row(name)).toContainText(section);
      }
      // The second one's parent is told about it (T3.1).
      await page
        .getByRole('main')
        .getByRole('link', { name: students[1] as string })
        .click();
      await press(peopleStrings.linkParent);
      await dialog().getByLabel(peopleStrings.search).fill(family.parent);
      await dialog().getByRole('button', { name: family.parent }).click();
      await button(peopleStrings.linkConfirm).click();
      await expect(page.getByRole('main').getByRole('link', { name: family.parent })).toBeVisible();
      await people().click();
      await create('teacher', teacherName);
      const code = (await page.getByRole('main').locator('dd [aria-hidden]').textContent()) ?? '';
      const password = (await passwordShown().textContent()) ?? '';
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
      await page.getByRole('main').getByRole('link', { name: section }).click();
      await press(sectionStrings.assign);
      await dialog().getByRole('button', { name: teacherName }).click();
      await button(sectionStrings.assignConfirm).click();
      await expect(page.getByRole('main').getByRole('link', { name: teacherName })).toBeVisible();
      await press(calendarStrings.extra);
      await field(calendarStrings.date).fill(today());
      await field(sectionStrings.from).fill('00:00');
      await field(sectionStrings.to).fill('00:20');
      await button(calendarStrings.add).click();
      await expect(dialog()).toHaveCount(0);

      // The teacher's part, in a browser of their own.
      const own = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1280, height: 800 },
      });
      const teacher = await own.newPage();
      const main = teacher.getByRole('main');
      const sheet = teacher.getByRole('dialog');
      const tap = (name: string) => teacher.getByRole('button', { name, exact: true }).click();
      const mark = (name: string, status: string) =>
        main.getByRole('group', { name }).getByRole('button', { name: status });
      await teacher.goto('/login');
      await teacher.getByLabel(strings.login.code).fill(code);
      await teacher.getByLabel(strings.login.password, { exact: true }).fill(password);
      await teacher.getByRole('button', { name: strings.login.submit, exact: true }).click();
      await changePassword(teacher, password);
      await expect(main.getByText(sessionStrings.missing)).toBeVisible();
      await audit('the teacher’s sessions', teacher);
      await main.getByRole('link', { name: new RegExp(sessionStrings.take) }).click();
      await expect(main.getByRole('group')).toHaveCount(3);
      const { absent, late } = attendanceStrings.statuses;
      await mark(students[0] as string, absent).click();
      await mark(students[2] as string, late).click();
      await audit('an attendance list', teacher);

      // Back asks, and staying keeps the choices.
      await teacher.goBack();
      await expect(sheet.getByText(attendanceStrings.leaveBody)).toBeVisible();
      await auditQuestion('the question before leaving a list', teacher);
      await tap(attendanceStrings.stay);
      await expect(mark(students[0] as string, absent)).toHaveAttribute('aria-pressed', 'true');

      // The connection fails once, and the same choices go out with one tap.
      // On a small screen, from the end of the list: the answer must not stay out of sight.
      await teacher.setViewportSize({ width: 360, height: 340 });
      await teacher.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(teacher.getByRole('heading', { level: 1 })).not.toBeInViewport();
      await teacher.route('**/attendance', (route) => route.abort(), { times: 1 });
      await tap(attendanceStrings.send);
      await expect(sheet.getByText(`${absent}: 1 · ${late}: 1 · حاضر: 1`)).toBeVisible();
      await auditQuestion('the question before sending', teacher);
      await sheet.getByRole('button', { name: attendanceStrings.send, exact: true }).click();
      await expect(main.getByText(attendanceStrings.offline)).toBeInViewport({ ratio: 1 });
      await expect(mark(students[2] as string, late)).toHaveAttribute('aria-pressed', 'true');
      // The focus stays in the page, near the retry.
      expect(await teacher.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(
        true,
      );
      await audit('a failed sending', teacher);
      await teacher.setViewportSize({ width: 1280, height: 800 });
      await tap(strings.errors.retry);
      await expect(main.getByText(/^أُرسل الحضور \d\d:\d\d$/)).toBeVisible();
      await expect(
        main.getByRole('listitem').filter({ hasText: students[0] as string }),
      ).toContainText(absent);
      await expect(teacher.getByRole('heading', { level: 1 })).toBeFocused();
      await audit('a sent attendance', teacher);

      // One status is corrected (T2.3).
      const first = main.getByRole('listitem').filter({ hasText: students[0] as string });
      await first.getByRole('button').click();
      await sheet.getByText(attendanceStrings.statuses.excused, { exact: true }).click();
      await audit('a correction', teacher);
      await sheet.getByRole('button', { name: attendanceStrings.saveCorrection }).click();
      await expect(first).toContainText(attendanceStrings.statuses.excused);
      await expect(sheet).toHaveCount(0);

      // Nothing is left to lose: Back goes to the list, which knows.
      await teacher.goBack();
      await expect(main.getByText(sessionStrings.sent)).toBeVisible();
      await expect(sheet).toHaveCount(0);

      // The evaluation (T2.4): the first who attended, and on to the next.
      const [, present, tardy] = students as [string, string, string];
      const heading = (name: string) => teacher.getByRole('heading', { level: 1, name });
      const box = (name: string) => main.getByRole('textbox', { name });
      const grade = (subject: string, name: string) =>
        main.getByRole('group', { name: subject }).getByRole('button', { name, exact: true });
      const [best, , , worst] = evaluationStrings.grades;
      await main.getByRole('link', { name: new RegExp(sessionStrings.show) }).click();
      await main.getByRole('link', { name: present }).click();
      await expect(heading(present)).toBeFocused();
      await grade(evaluationStrings.subjects.memorization, best).click();
      await grade(evaluationStrings.subjects.behavior, worst).click();
      await box(evaluationStrings.note).fill('ملاحظة تجريبية\nفي سطرين');
      await box(evaluationStrings.assignment).fill('واجب تجريبي');
      await audit('an evaluation', teacher);
      await tap(evaluationStrings.saveNext);
      await expect(heading(tardy)).toBeFocused();
      await expect(box(evaluationStrings.note)).toHaveValue('');
      // Something that is not saved is not lost by Back.
      await grade(evaluationStrings.subjects.tajweed, best).click();
      await teacher.goBack();
      await expect(sheet.getByText(evaluationStrings.leaveBody)).toBeVisible();
      await auditQuestion('the question before leaving an evaluation', teacher);
      await tap(evaluationStrings.leave);
      // What was saved came back from the server.
      await expect(heading(present)).toBeVisible();
      await expect(box(evaluationStrings.note)).toHaveValue('ملاحظة تجريبية\nفي سطرين');
      await expect(box(evaluationStrings.assignment)).toHaveValue('واجب تجريبي');
      await main.getByRole('link', { name: sessionStrings.backToSession }).click();
      const evaluated = main.getByRole('listitem').filter({ hasText: present });
      await expect(evaluated).toContainText(attendanceStrings.evaluated);
      await audit('a session with an evaluation', teacher);
      // Only someone who attended keeps one, and losing it is agreed to.
      await evaluated.getByRole('button').click();
      await sheet.getByText(absent, { exact: true }).click();
      await auditQuestion('the question before an evaluation is deleted', teacher);
      await sheet.getByRole('button', { name: attendanceStrings.saveAndDelete }).click();
      await expect(evaluated).toContainText(absent);
      await expect(evaluated).not.toContainText(attendanceStrings.evaluated);
      await own.close();

      // The parent's part (T3.1): told of both, of no evaluation that is gone, and of nobody else.
      const home = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1280, height: 800 },
      });
      const parent = await home.newPage();
      await signInAs(parent, family.code, family.password);
      await changePassword(parent, family.password);
      const news = parent.getByText(strings.shell.newNotifications);
      await expect(news).toBeAttached();
      await parent.getByRole('link', { name: strings.shell.notifications }).click();
      const notices = parent.getByRole('main').getByRole('listitem');
      await expect(notices).toHaveCount(2);
      await expect(notices.nth(0)).toContainText(/تصحيح: .*غائب/);
      await expect(notices.nth(1)).toContainText(/حاضر اليوم/);
      for (const notice of await notices.all()) await expect(notice).toContainText(present);
      await expect(news).toHaveCount(0);
      await audit('the parent’s inbox', parent);
      await parent.reload();
      await expect(notices).toHaveCount(2);
      await expect(notices.nth(0)).not.toContainText(inboxStrings.unread);

      // Their pages (T3.3): the child that was chosen, and only that one.
      const shown = parent.getByRole('main');
      const go = (name: string) => navigation(parent).getByRole('link', { name }).click();
      await go(strings.tabs.home);
      await shown.getByRole('button', { name: present }).click();
      const last = shown.getByRole('region', { name: familyStrings.last });
      await expect(last).toContainText(absent);
      await expect(last).toContainText(section);
      await expect(shown.getByText('واجب تجريبي')).toBeVisible();
      await audit('the parent’s home', parent);
      await go(strings.tabs.record);
      await expect(shown.getByRole('listitem')).toHaveCount(1);
      await expect(shown.getByRole('listitem')).toContainText(absent);
      await audit('the record', parent);
      await go(strings.tabs.contact);
      await expect(shown.getByRole('link', { name: familyStrings.call })).toHaveAttribute(
        'href',
        'tel:+96265550100',
      );
      await audit('the contact page', parent);
      await home.close();
    });

    test('19. an admin completes, corrects and settles the previous sessions of a section', async () => {
      test.slow(); // Every screen is audited at three widths.
      const [section, late] = ['شعبة تجريبية 4', 'طالب تجريبي 44'];
      const main = page.getByRole('main');
      const button = (name: string) => dialog().getByRole('button', { name, exact: true });
      const field = (label: string) => dialog().getByLabel(label, { exact: true });
      const toSection = async () => {
        await navigation(page).getByRole('link', { name: strings.tabs.sections }).click();
        await main.getByRole('link', { name: section }).click();
      };
      const session = (from: string) => main.getByRole('listitem').filter({ hasText: from });

      // A student who came after the attendance was sent, and a second session that nobody recorded. It was
      // yesterday, so it has begun at any hour of the day, and the student was in the section since then.
      const yesterday = addDays(today(), -1);
      await people().click();
      await openForm('student');
      await page.getByLabel(peopleStrings.fullName).fill(late);
      await press(peopleStrings.genders.male);
      await page
        .getByLabel(enrollmentStrings.name, { exact: true })
        .selectOption({ label: section });
      await page.getByLabel(enrollmentStrings.from).fill(yesterday);
      await press(peopleStrings.saveStudent);
      await expect(row(late)).toContainText(section);
      await toSection();
      await press(calendarStrings.extra);
      await field(calendarStrings.date).fill(yesterday);
      await field(sectionStrings.from).fill('00:21');
      await field(sectionStrings.to).fill('00:31');
      await button(calendarStrings.add).click();
      await expect(dialog()).toHaveCount(0);

      await main.getByRole('link', { name: pastStrings.title }).click();
      await expect(session('00:00')).toContainText(pastStrings.withoutStatus(1));
      await audit('the previous sessions');
      await session('00:00').getByRole('link').click();
      await expect(row(late)).toContainText(attendanceStrings.none);
      await audit('a session without one status');
      await row(late).getByRole('button').click();
      await expect(dialog()).toContainText(attendanceStrings.enteredLate(late).slice(0, 10));
      await auditQuestion('the question about a late student');
      await dialog().getByText(attendanceStrings.statuses.present, { exact: true }).click();
      await button(attendanceStrings.save).click();
      await expect(row(late)).toContainText(attendanceStrings.evaluate);
      await expect(dialog()).toHaveCount(0);

      // Back leads to the page it was opened from, which knows.
      await page.goBack();
      await expect(session('00:00')).toContainText(pastStrings.open);
      await session('00:21').getByRole('link').click();
      await expect(main.getByText(attendanceStrings.hint)).toBeVisible();
      await audit('the attendance, for an admin');
      await main.getByRole('button', { name: pastStrings.notHeld, exact: true }).click();
      await auditQuestion('the question whether it was not held, for an admin');
      await button(attendanceStrings.notHeldConfirm).click();
      await expect(dialog()).toHaveCount(0);

      await toSection();
      await main.getByRole('link', { name: pastStrings.title }).click();
      await expect(session('00:21')).toContainText(pastStrings.notHeld);
      await audit('a session that was not held');
      await session('00:21').getByRole('button').click();
      await auditQuestion('the question before taking it back');
      await button(calendarStrings.undo).click();
      await expect(session('00:21').getByRole('link')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    });
  });
