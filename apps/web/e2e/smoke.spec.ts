// The whole stack in one pass: the built app, the real API, a seeded account, the session cookie.
import { expect, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { signIn } from './support/accounts.ts';

test('a parent signs in and reaches the parent home', async ({ page, context }) => {
  await signIn(page, 'parent');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(strings.login.title)).toHaveCount(0);
  const cookies = await context.cookies();
  expect(cookies.map((cookie) => cookie.name).some((name) => name.startsWith('__Host-'))).toBe(
    true,
  );
});
