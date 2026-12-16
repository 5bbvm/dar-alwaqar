// Every wrangler command the workflow policy allows must use only flags the pinned wrangler knows.
// A flag that does not exist would otherwise surface only in a token job's first real run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HARDENED, WRANGLER_COMMANDS } from './workflow-policy.ts';

const wrangler = resolve('tools/deploy/node_modules/wrangler/bin/wrangler.js');
const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-wrangler-flags-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** The words naming the subcommand: everything before the first argument. */
function subcommand(args: string): string[] {
  const words = args.split(' ');
  const end = words.findIndex((word) => !/^[a-z][a-z0-9-]*$/.test(word));
  return end === -1 ? words : words.slice(0, end);
}

/** The flags used, ignoring anything inside double quotes (SQL text, paths, messages). */
function flags(args: string): string[] {
  return args
    .replaceAll(/"[^"]*"/g, '""')
    .split(' ')
    .filter((word) => word.startsWith('-'));
}

function knownFlags(command: readonly string[]): Set<string> {
  const help = execFileSync(process.execPath, [wrangler, ...command, '--help'], {
    cwd: folder,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: 'true',
      WRANGLER_LOG_PATH: join(folder, 'logs'),
      WRANGLER_SEND_METRICS: 'false',
    },
  });
  // Option lines only ("  -c, --config  Path to …"): a flag named in a description proves nothing.
  const options = [...help.matchAll(/^\s+((?:-{1,2}[A-Za-z][\w-]*(?:,\s*)?)+)/gm)];
  return new Set(
    options.flatMap(([, names = '']) => names.split(/,\s*/).map((name) => name.trim())),
  );
}

describe('the allowed wrangler commands against the pinned wrangler', () => {
  it.each(WRANGLER_COMMANDS.map(({ args }) => args))(
    '%s',
    (args) => {
      const known = knownFlags(subcommand(args));
      const used = [...flags(args), ...flags(HARDENED.trim()), '--env'];
      expect(used.filter((flag) => !known.has(flag))).toEqual([]);
    },
    60_000,
  );

  it('would notice a flag the command does not have', () => {
    expect(knownFlags(['d1', 'time-travel', 'info']).has('--remote')).toBe(false);
    expect(knownFlags(['d1', 'execute']).has('--remote')).toBe(true);
  }, 60_000);
});
