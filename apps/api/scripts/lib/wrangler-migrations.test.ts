// Spike evidence (T0.4, D-072): wrangler's own migration path, the one CI uses for remote
// databases, applies a trigger with a `BEGIN … END;` body intact. A wrong statement split would
// either fail the apply or leave a broken trigger. Runs against a local D1 in a temporary folder.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The package's own CLI entry, next to its main module (the bin path is not an export).
const wranglerBin = join(
  dirname(createRequire(import.meta.url).resolve('wrangler')),
  '..',
  'bin',
  'wrangler.js',
);
const dir = mkdtempSync(join(tmpdir(), 'dar-alwaqar-migrations-'));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function wrangler(args: readonly string[]): string {
  return execFileSync(
    process.execPath,
    [wranglerBin, ...args, '--persist-to', join(dir, 'state')],
    {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_LOG_PATH: join(dir, 'logs'),
        CI: 'true',
      },
    },
  );
}

describe('wrangler d1 migrations apply (local)', () => {
  it('applies trigger bodies intact, so the table is append-only', () => {
    mkdirSync(join(dir, 'migrations'));
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'migrations-spike',
        compatibility_date: '2026-11-27',
        send_metrics: false,
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'spike',
            database_id: '00000000-0000-0000-0000-000000000000',
            migrations_dir: 'migrations',
          },
        ],
      }),
    );
    writeFileSync(
      join(dir, 'migrations', '0001_log.sql'),
      [
        'CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, entry TEXT NOT NULL);',
        "CREATE TRIGGER log_no_update BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT, 'log is append-only'); END;",
        "CREATE TRIGGER log_no_delete BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT, 'log is append-only'); END;",
        "INSERT INTO log (entry) VALUES ('first');",
        '',
      ].join('\n'),
    );

    wrangler(['d1', 'migrations', 'apply', 'DB', '--local']);

    const triggers = wrangler([
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      '--command',
      "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
    ]);
    expect(triggers).toContain('log_no_delete');
    expect(triggers).toContain('log_no_update');

    let failure = '';
    try {
      wrangler(['d1', 'execute', 'DB', '--local', '--command', "UPDATE log SET entry = 'x'"]);
    } catch (error) {
      const { stdout, stderr } = error as { stdout?: string; stderr?: string };
      failure = `${stdout ?? ''}${stderr ?? ''}`;
    }
    expect(failure).toContain('log is append-only');
  });
});
