// Token jobs: judges wrangler's output about the remote account, which an earlier step wrote to a
// file (T0.8a plan §3.2, §3.3). This code never holds the token.
// Usage:
//   node scripts/deploy/remote-check.ts migrations <output file>
//   node scripts/deploy/remote-check.ts blocklist <staging|production> <output file>
//   node scripts/deploy/remote-check.ts top-level <output file> <exit code file>
//   node scripts/deploy/remote-check.ts proof-bare|proof-invalid <output file> <exit code file>
//   node scripts/deploy/remote-check.ts bookmark <output file>
//   node scripts/deploy/remote-check.ts closed <output file>
//   node scripts/deploy/remote-check.ts restored <output file>
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { migrationNames } from './lib/artifact.ts';
import { main, UsageError } from './lib/cli.ts';
import {
  answerSummary,
  bareDeployRefused,
  blocklistCount,
  bookmarkOf,
  closedProven,
  invalidVersionRefused,
  migrationState,
  restoredBookmarks,
  topLevelAbsent,
} from './lib/remote.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

const read = (path: string): string => readFileSync(path, 'utf8');

await main(() => {
  const [kind = '', first = '', second = ''] = process.argv.slice(2);
  if (kind === 'migrations' && first !== '') {
    const state = migrationState(read(first), migrationNames(readdirSync('apps/api/migrations')));
    if (state.unknown.length > 0) {
      throw new Error(`the database has migrations the code does not: ${state.unknown.join(', ')}`);
    }
    if (state.pending.length > 0) {
      throw new Error(
        `pending migrations (run data.yml migrate first): ${state.pending.join(', ')}`,
      );
    }
    process.stdout.write('Migrations: none pending\n');
  } else if (kind === 'blocklist' && isDeployEnvironment(first) && second !== '') {
    const target = readTarget(read('apps/api/wrangler.jsonc'), first);
    const count = blocklistCount(read(second));
    if (count > 0) {
      process.stdout.write(`Breached-password list: ${count} entries\n`);
    } else if (target.blocklistEnforced) {
      throw new Error('the breached-password list is empty (D-085)');
    } else {
      process.stdout.write(
        '::warning::the breached-password list is empty; allowed only while the target is unreachable\n',
      );
    }
  } else if (kind === 'top-level' && first !== '' && second !== '') {
    const exitCode = Number.parseInt(read(second).trim(), 10);
    if (!topLevelAbsent(read(first), exitCode)) {
      throw new Error(
        `a top-level Worker may exist, or its absence could not be confirmed (D-093): ${answerSummary(read(first), exitCode)}`,
      );
    }
    process.stdout.write('Top-level Worker: absent\n');
  } else if ((kind === 'proof-bare' || kind === 'proof-invalid') && first !== '' && second !== '') {
    const exitCode = Number.parseInt(read(second).trim(), 10);
    const refused =
      kind === 'proof-bare'
        ? bareDeployRefused(read(first), exitCode)
        : invalidVersionRefused(read(first), exitCode);
    if (!refused)
      throw new Error(`${kind}: not refused the expected way; read the step's output file`);
    process.stdout.write(`${kind}: refused as expected\n`);
  } else if (kind === 'bookmark' && first !== '') {
    const bookmark = bookmarkOf(read(first));
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (summary !== undefined && summary !== '') {
      appendFileSync(summary, `Time Travel bookmark before this change: \`${bookmark}\`\n`);
    }
    process.stdout.write(`Time Travel bookmark: ${bookmark}\n`);
  } else if (kind === 'closed' && first !== '') {
    if (!closedProven(read(first), Date.now())) {
      throw new Error(
        'no erasure preview or reconciliation finished in the last 6 hours, so nothing proves the service is closed: run erasures:reconcile --preview first (D-107, D-110)',
      );
    }
    process.stdout.write(
      'Closed: an erasure preview or reconciliation finished in the last 6 hours\n',
    );
  } else if (kind === 'restored' && first !== '') {
    const { bookmark, previous } = restoredBookmarks(read(first));
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (summary !== undefined && summary !== '') {
      appendFileSync(
        summary,
        `Restored to bookmark \`${bookmark}\`. To undo, restore to \`${previous}\`.\n`,
      );
    }
    process.stdout.write(`Restored to ${bookmark}; to undo, restore to ${previous}\n`);
  } else {
    throw new UsageError('usage: remote-check.ts migrations|blocklist|top-level ...');
  }
});
