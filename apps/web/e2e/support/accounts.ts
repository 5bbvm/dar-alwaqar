// The synthetic accounts of this run (seeded by the API's scripts/e2e-seed.ts) and signing in
// through the real login screen.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { strings } from '../../src/platform/i18n/strings.ts';

export type AccountKey =
  | 'student'
  | 'parent'
  | 'teacher'
  | 'admin'
  | 'parentTeacher'
  | 'forcedChange'
  | 'signOut'
  | 'restored'
  | 'twoTabs'
  | 'isolation'
  | 'mfaA'
  | 'mfaB'
  | 'mfaC'
  | 'mfaD';

export interface Credential {
  readonly loginCode: string;
  readonly password: string;
  readonly roles: readonly string[];
}

let cache: Record<string, Credential> | undefined;

export function account(key: AccountKey): Credential {
  const state = process.env['DAR_E2E_STATE'];
  if (state === undefined) throw new Error('Run the end-to-end tests with `pnpm e2e`.');
  cache ??= JSON.parse(readFileSync(join(state, 'credentials.json'), 'utf8')) as Record<
    string,
    Credential
  >;
  const found = cache[key];
  if (found === undefined) throw new Error(`no seeded account ${key}`);
  return found;
}

/** Fills the login form and submits it; the caller asserts where it leads. */
export async function signIn(page: Page, key: AccountKey): Promise<void> {
  const { loginCode, password } = account(key);
  await page.goto('/login');
  await page.getByLabel(strings.login.code).fill(loginCode);
  await page.getByLabel(strings.login.password, { exact: true }).fill(password);
  await page.getByRole('button', { name: strings.login.submit, exact: true }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}
