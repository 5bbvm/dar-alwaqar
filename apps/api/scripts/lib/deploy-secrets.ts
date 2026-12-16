// The Worker secrets generator (T0.8a plan §4.5, D-104 answer 5, D-105). Run by the account holder on
// their own computer, once per environment. It generates the three Worker secrets, stores them in the
// holder's password manager through its command-line tool, then sets them as GitHub environment
// secrets. Every value travels on a child process's stdin: never in argv (visible in process lists),
// never on the clipboard, never on screen or disk.
import { randomBytes } from 'node:crypto';
import { REQUIRED_SECRETS } from '../../src/platform/config/schema.ts';

export const SECRET_ENVIRONMENTS = ['staging', 'production'] as const;
export type SecretEnvironment = (typeof SECRET_ENVIRONMENTS)[number];

/** Password managers whose command-line tool takes a new entry on stdin. */
export const VAULTS = ['bw', 'op'] as const;
export type Vault = (typeof VAULTS)[number];

export type SecretName = (typeof REQUIRED_SECRETS)[number];
export type WorkerSecrets = Readonly<Record<SecretName, string>>;

export interface RunResult {
  readonly code: number;
  readonly stdout: string;
}
/** Runs a command; `stdin` is written to the child and closed. Never logs its arguments or input. */
export type Runner = (
  command: string,
  args: readonly string[],
  stdin?: string,
) => Promise<RunResult>;

export class SecretsSetupError extends Error {
  override readonly name = 'SecretsSetupError';
}

const KEY_BYTES = 32;

/** Fresh keys, all distinct: the throttle key, the TOTP keyring and the recovery keyring (D-098). */
export function generateWorkerSecrets(
  random: (size: number) => Buffer = randomBytes,
): WorkerSecrets {
  const throttle = random(KEY_BYTES);
  const totp = random(KEY_BYTES);
  const recovery = random(KEY_BYTES);
  if (throttle.equals(totp) || throttle.equals(recovery) || totp.equals(recovery)) {
    throw new SecretsSetupError('the random source repeated a key');
  }
  return {
    AUTH_THROTTLE_KEY: throttle.toString('base64'),
    MFA_TOTP_KEYS: `t1:${totp.toString('base64')}`,
    MFA_RECOVERY_KEYS: `r1:${recovery.toString('base64')}`,
  };
}

/** The password-manager command and the entry it reads from stdin. */
export function vaultEntry(
  vault: Vault,
  environment: SecretEnvironment,
  secrets: WorkerSecrets,
  createdOn: string,
): { readonly command: string; readonly args: readonly string[]; readonly stdin: string } {
  // The creation time in the title tells entries apart if a failed run is repeated (D-105).
  const title = `dar-alwaqar ${environment} Worker secrets ${createdOn}`;
  const note = `Created ${createdOn} by deploy:secrets. Needed to restore the ${environment} Worker; without the MFA keys every TOTP secret and recovery code is unusable (D-104 answer 5).`;
  const names = Object.keys(secrets) as SecretName[];
  if (vault === 'bw') {
    const item = {
      type: 2,
      name: title,
      notes: note,
      secureNote: { type: 0 },
      fields: names.map((name) => ({ name, value: secrets[name], type: 1 })),
      reprompt: 1,
    };
    // `bw create item` reads the base64-encoded JSON item from stdin.
    return {
      command: 'bw',
      args: ['create', 'item'],
      stdin: Buffer.from(JSON.stringify(item)).toString('base64'),
    };
  }
  const item = {
    title,
    category: 'SECURE_NOTE',
    fields: [
      { id: 'notesPlain', type: 'STRING', purpose: 'NOTES', label: 'notesPlain', value: note },
      ...names.map((name) => ({
        id: name.toLowerCase(),
        type: 'CONCEALED',
        label: name,
        value: secrets[name],
      })),
    ],
  };
  // `op item create` reads a JSON item template from stdin.
  return {
    command: 'op',
    args: ['item', 'create', '--format', 'json'],
    stdin: JSON.stringify(item),
  };
}

async function mustSucceed(
  runner: Runner,
  what: string,
  command: string,
  args: readonly string[],
  stdin?: string,
): Promise<RunResult> {
  const result = await runner(command, args, stdin);
  if (result.code !== 0) throw new SecretsSetupError(`${what} failed (exit ${result.code})`);
  return result;
}

export interface SetupOptions {
  readonly environment: SecretEnvironment;
  readonly vault: Vault;
  readonly repository: string;
  readonly runner: Runner;
  readonly random?: (size: number) => Buffer;
  /** The creation time written into the entry; defaults to now (UTC, to the second). */
  readonly today?: string;
}

/**
 * The whole run. Refuses before generating anything if a secret already exists in that environment:
 * a second run would replace the MFA keys and make every stored TOTP secret and recovery code
 * unusable. Returns the names it set; on a failure part-way, the error names those already set.
 */
export async function setUpWorkerSecrets(options: SetupOptions): Promise<readonly SecretName[]> {
  const { environment, vault, repository, runner } = options;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new SecretsSetupError('the repository must be owner/name');
  }
  await mustSucceed(runner, 'gh auth status', 'gh', ['auth', 'status']);
  const listed = await mustSucceed(runner, 'listing the environment secrets', 'gh', [
    'secret',
    'list',
    '--env',
    environment,
    '--repo',
    repository,
    '--json',
    'name',
  ]);
  let existing: unknown;
  try {
    existing = JSON.parse(listed.stdout);
  } catch {
    throw new SecretsSetupError('gh secret list did not answer JSON');
  }
  if (!Array.isArray(existing)) throw new SecretsSetupError('gh secret list did not answer a list');
  const present = new Set(existing.map((entry) => (entry as { name?: unknown }).name));
  const clash = REQUIRED_SECRETS.filter((name) => present.has(name));
  if (clash.length > 0) {
    throw new SecretsSetupError(
      `${environment} already has ${clash.join(', ')}; refusing to replace them (rotating the MFA keys is a runbook of its own, D-098)`,
    );
  }
  if (vault === 'bw') {
    const status = await mustSucceed(runner, 'bw status', 'bw', ['status']);
    let state: unknown;
    try {
      state = (JSON.parse(status.stdout) as { status?: unknown }).status;
    } catch {
      state = undefined;
    }
    if (state !== 'unlocked') throw new SecretsSetupError('unlock Bitwarden first (bw unlock)');
  } else {
    await mustSucceed(runner, 'op whoami (sign in to 1Password first)', 'op', ['whoami']);
  }

  const secrets = generateWorkerSecrets(options.random);
  const entry = vaultEntry(
    vault,
    environment,
    secrets,
    options.today ?? new Date().toISOString().slice(0, 19),
  );
  await mustSucceed(
    runner,
    'storing the entry in the password manager',
    entry.command,
    entry.args,
    entry.stdin,
  );

  const set: SecretName[] = [];
  for (const name of REQUIRED_SECRETS) {
    const result = await runner(
      'gh',
      ['secret', 'set', name, '--env', environment, '--repo', repository],
      secrets[name],
    );
    if (result.code !== 0) {
      throw new SecretsSetupError(
        `setting ${name} failed; already set: ${set.length === 0 ? 'none' : set.join(', ')}. Delete those environment secrets and this run's password-manager entry yourself (its keys were never used), then run again (docs/operations/deploy.md).`,
      );
    }
    set.push(name);
  }
  return set;
}
