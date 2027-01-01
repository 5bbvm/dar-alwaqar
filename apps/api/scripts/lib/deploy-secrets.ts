// The Worker secrets generator (T0.8a plan §4.5, D-104 answer 5, D-105). Run by the account holder on
// their own computer, once per environment. It generates the three Worker secrets, stores them in the
// holder's password manager through its command-line tool, then sets them as GitHub environment
// secrets. Every value travels on a child process's stdin: never in argv (visible in process lists),
// never on the clipboard, never on screen or disk.
//
// An environment in use gets a secret that a later feature needs with `--only` (T2.3b, D-136): one new name,
// and nothing that exists is touched.
import { createECDH, randomBytes } from 'node:crypto';

export const SECRET_ENVIRONMENTS = ['staging', 'production'] as const;
export type SecretEnvironment = (typeof SECRET_ENVIRONMENTS)[number];

/** Password managers whose command-line tool takes a new entry on stdin. */
export const VAULTS = ['bw', 'op'] as const;
export type Vault = (typeof VAULTS)[number];

/** What an environment's first run makes. Every later one has a run of its own (`LATER_SECRETS`, D-136). */
export const FIRST_SECRETS = ['AUTH_THROTTLE_KEY', 'MFA_TOTP_KEYS', 'MFA_RECOVERY_KEYS'] as const;
export type SecretName = (typeof FIRST_SECRETS)[number];
export type WorkerSecrets = Readonly<Record<SecretName, string>>;

/** Secrets that come after an environment's first set-up, one at a time. */
export const LATER_SECRETS = ['NOTES_KEYS', 'VAPID_PRIVATE_KEY'] as const;
export type LaterSecretName = (typeof LATER_SECRETS)[number];

interface LaterSecret {
  readonly value: string;
  /** What is not secret and must be written down elsewhere, such as in the Worker's configuration. */
  readonly publicValue?: string;
}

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

const LATER: Readonly<
  Record<
    LaterSecretName,
    { readonly loss: string; readonly make: (random: (size: number) => Buffer) => LaterSecret }
  >
> = {
  NOTES_KEYS: {
    loss: 'without it every note and assignment about a student is unreadable, also in every backup (docs/operations/notes-keys.md)',
    make: (random) => ({ value: `n1:${random(KEY_BYTES).toString('base64')}` }),
  },
  // A P-256 key pair (RFC 8292). Browsers get the public half, so it is no secret.
  VAPID_PRIVATE_KEY: {
    loss: 'without it every phone must allow the notifications again',
    make: (random) => {
      const secret = random(KEY_BYTES);
      const pair = createECDH('prime256v1');
      // Refuses a number outside the curve's range, which 32 random bytes practically never are.
      pair.setPrivateKey(secret);
      return {
        // Not read back from `pair`, which drops leading zeros.
        value: secret.toString('base64url'),
        publicValue: pair.getPublicKey('base64url'),
      };
    },
  },
};

export const generateLaterSecret = (
  name: LaterSecretName,
  random: (size: number) => Buffer = randomBytes,
): LaterSecret => LATER[name].make(random);

/** The password-manager command and the entry it reads from stdin. */
export function vaultEntry(
  vault: Vault,
  environment: SecretEnvironment,
  secrets: Readonly<Record<string, string>>,
  createdOn: string,
  later?: { readonly only: LaterSecretName; readonly publicValue?: string | undefined },
): { readonly command: string; readonly args: readonly string[]; readonly stdin: string } {
  const only = later?.only;
  // Kept beside its private half: no tool derives it again, and it is needed only with a later ticket.
  const open =
    later?.publicValue === undefined ? [] : [['public key, not secret', later.publicValue]];
  // The creation time in the title tells entries apart if a failed run is repeated (D-105).
  const title = `dar-alwaqar ${environment} ${only ?? 'Worker secrets'} ${createdOn}`;
  const loss =
    only === undefined
      ? 'without the MFA keys every TOTP secret and recovery code is unusable (D-104 answer 5)'
      : LATER[only].loss;
  const note = `Created ${createdOn} by deploy:secrets. Needed to restore the ${environment} Worker; ${loss}.`;
  const entries = Object.entries(secrets);
  if (vault === 'bw') {
    const item = {
      type: 2,
      name: title,
      notes: note,
      secureNote: { type: 0 },
      // Type 1 is hidden, type 0 is plain text.
      fields: [
        ...entries.map(([name, value]) => ({ name, value, type: 1 })),
        ...open.map(([name, value]) => ({ name, value, type: 0 })),
      ],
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
      ...entries.map(([name, value]) => ({
        id: name.toLowerCase(),
        type: 'CONCEALED',
        label: name,
        value,
      })),
      ...open.map(([label, value]) => ({ id: 'public_key', type: 'STRING', label, value })),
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

/** Signed in, nothing that would be replaced, and the password manager open: before anything is generated. */
async function ready(
  { environment, vault, repository, runner }: SetupOptions,
  names: readonly string[],
): Promise<void> {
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
  const clash = names.filter((name) => present.has(name));
  if (clash.length > 0) {
    throw new SecretsSetupError(
      `${environment} already has ${clash.join(', ')}; refusing to replace them (changing a key has runbooks of its own, docs/operations/mfa-keys.md and notes-keys.md). Check that the password manager holds its entry: GitHub never shows a secret again`,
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
}

const store = async (
  { environment, vault, runner, today }: SetupOptions,
  secrets: Readonly<Record<string, string>>,
  later?: { readonly only: LaterSecretName; readonly publicValue?: string | undefined },
): Promise<void> => {
  const createdOn = today ?? new Date().toISOString().slice(0, 19);
  const { command, args, stdin } = vaultEntry(vault, environment, secrets, createdOn, later);
  await mustSucceed(runner, 'storing the entry in the password manager', command, args, stdin);
};

const setSecret = async (
  { environment, repository, runner }: SetupOptions,
  name: string,
  value: string,
): Promise<boolean> =>
  (await runner('gh', ['secret', 'set', name, '--env', environment, '--repo', repository], value))
    .code === 0;

/**
 * The whole first run. Refuses before generating anything if a secret already exists in that environment:
 * a second run would replace the MFA keys and make every stored TOTP secret and recovery code
 * unusable. Returns the names it set; on a failure part-way, the error names those already set.
 */
export async function setUpWorkerSecrets(options: SetupOptions): Promise<readonly SecretName[]> {
  await ready(options, FIRST_SECRETS);
  const secrets = generateWorkerSecrets(options.random);
  await store(options, secrets);

  const set: SecretName[] = [];
  for (const name of FIRST_SECRETS) {
    if (!(await setSecret(options, name, secrets[name]))) {
      throw new SecretsSetupError(
        `setting ${name} was not confirmed, so it may be set; already set: ${set.length === 0 ? 'none' : set.join(', ')}. Look which secrets ${options.environment} has, and delete these there yourself, ${name} included. Only when none of them is left, delete this run's password-manager entry (its keys were never used) and run again (docs/operations/deploy.md).`,
      );
    }
    set.push(name);
  }
  return set;
}

/**
 * One secret for an environment that may be in use. Refuses one that exists: replacing the notes' keys would
 * make every note unreadable. Returns what is not secret, to be written down.
 */
export async function addSecret(
  options: SetupOptions & { readonly only: LaterSecretName },
): Promise<string | undefined> {
  const { only, random } = options;
  await ready(options, [only]);
  const { value, publicValue } = generateLaterSecret(only, random);
  await store(options, { [only]: value }, { only, publicValue });
  if (!(await setSecret(options, only, value))) {
    throw new SecretsSetupError(
      `setting ${only} was not confirmed, so it may be set. Keep this run's password-manager entry, and look whether ${options.environment} has ${only}. If it has, the entry holds its value: go on with docs/operations/deploy.md as after a normal run. Only if it has not, delete the entry and run again (docs/operations/deploy.md).`,
    );
  }
  return publicValue;
}
