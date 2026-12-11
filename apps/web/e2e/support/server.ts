// The local server's restarts. wrangler dev restarts whenever a file it serves changes, and a
// request caught in a restart can hang; a test that changes a built file waits the restart out
// before the browser asks for anything. The runner writes the server's output to the run's folder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';

/** The file scripts/e2e.ts writes the server's output to (SERVER_LOG_FILE). */
const LOG_FILE = 'server.log';
/** The line wrangler dev prints once a restart is over. */
const READY = 'Local server updated and ready';

function restarts(): number {
  const state = process.env['DAR_E2E_STATE'];
  if (state === undefined) throw new Error('Run the end-to-end tests with `pnpm e2e`.');
  return readFileSync(join(state, LOG_FILE), 'utf8').split(READY).length - 1;
}

/** Runs `change` (a write to a served file) and returns once the server restarted after it. */
export async function afterRestart(change: () => void): Promise<void> {
  const before = restarts();
  change();
  await expect.poll(restarts, { timeout: 30_000 }).toBeGreaterThan(before);
}
