// End-to-end tests (T0.7 plan P4.2). Run through `pnpm e2e` (scripts/e2e.ts), which starts the server
// on a fresh database and names this run's private folder in DAR_E2E_STATE; all output goes there.
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const state = process.env['DAR_E2E_STATE'];
if (state === undefined) throw new Error('Run the end-to-end tests with `pnpm e2e`.');

export default defineConfig({
  testDir: 'e2e',
  outputDir: join(state, 'results'),
  // One worker: the API's per-address login limit is shared by every test (60 a minute).
  workers: 1,
  fullyParallel: false,
  forbidOnly: process.env['CI'] !== undefined,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:8787',
    // The installed Chrome, so no browser is downloaded (plan P4.2, T2); CI's floats (S22).
    channel: 'chrome',
    locale: 'ar',
    timezoneId: 'Asia/Amman',
    trace: 'off',
  },
});
