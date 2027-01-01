// Usage (from apps/api, on the account holder's computer only):
//   node scripts/deploy-secrets.ts --env <staging|production> --vault <bw|op> --repo <owner/name> [--only <name>]
// Generates the Worker's three secrets once per environment, stores them in the password manager
// through its command-line tool, then sets them as GitHub environment secrets. Prints names only
// (D-104 answer 5, D-105). With --only it adds one later secret to an environment in use, and prints the public
// half of a key pair (D-136). Needs `gh` signed in, and Bitwarden unlocked or 1Password signed in.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  addSecret,
  LATER_SECRETS,
  type LaterSecretName,
  type Runner,
  SECRET_ENVIRONMENTS,
  type SecretEnvironment,
  setUpWorkerSecrets,
  VAULTS,
  type Vault,
} from './lib/deploy-secrets.ts';

// On Windows, gh, bw and op may be .cmd shims, which only a shell can start, and cmd.exe looks in
// the current folder before PATH. So every command runs from a fresh empty folder, and its
// arguments (constants or validated names, never secret values) are checked before they reach
// the shell.
const PLAIN_ARGUMENT = /^[A-Za-z0-9_./:@-]+$/;

/** Runs a command with stdin piped; its output is captured, never echoed. */
const runner: Runner = (command, args, stdin) =>
  new Promise((resolve, reject) => {
    if (![command, ...args].every((part) => PLAIN_ARGUMENT.test(part))) {
      reject(new Error('refusing a command argument that is not plain'));
      return;
    }
    const windows = process.platform === 'win32';
    const child = windows
      ? spawn([command, ...args].join(' '), {
          cwd: emptyFolder,
          shell: true,
          stdio: ['pipe', 'pipe', 'inherit'],
        })
      : spawn(command, [...args], { cwd: emptyFolder, stdio: ['pipe', 'pipe', 'inherit'] });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout }));
    child.stdin.end(stdin ?? '');
  });

const { values } = parseArgs({
  options: {
    env: { type: 'string' },
    vault: { type: 'string' },
    repo: { type: 'string' },
    only: { type: 'string' },
  },
});
const environment = values.env ?? '';
const vault = values.vault ?? '';
const repository = values.repo ?? '';
if (!(SECRET_ENVIRONMENTS as readonly string[]).includes(environment)) {
  process.stderr.write('--env must be staging or production\n');
  process.exit(2);
}
if (!(VAULTS as readonly string[]).includes(vault)) {
  process.stderr.write(
    '--vault must be bw (Bitwarden) or op (1Password); KeePassXC is not supported (D-105: keepassxc-cli would need the database password through the generator)\n',
  );
  process.exit(2);
}

const { only } = values;
if (only !== undefined && !(LATER_SECRETS as readonly string[]).includes(only)) {
  process.stderr.write(`--only must be one of ${LATER_SECRETS.join(', ')}\n`);
  process.exit(2);
}

// Created only after the arguments are checked, and removed at the end.
const emptyFolder = mkdtempSync(join(tmpdir(), 'deploy-secrets-'));
try {
  const options = {
    environment: environment as SecretEnvironment,
    vault: vault as Vault,
    repository,
    runner,
  };
  const publicValue =
    only === undefined ? undefined : await addSecret({ ...options, only: only as LaterSecretName });
  const set = only === undefined ? await setUpWorkerSecrets(options) : [only];
  process.stdout.write(
    `Stored in the password manager and set in the ${environment} environment: ${set.join(', ')}\n`,
  );
  if (publicValue !== undefined) process.stdout.write(`Public key, not secret: ${publicValue}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'failed'}\n`);
  process.exitCode = 1;
} finally {
  rmSync(emptyFolder, { recursive: true, force: true });
}
