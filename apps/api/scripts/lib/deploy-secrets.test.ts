import { createPublicKey, sign, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/platform/config/schema.ts';
import { isKeyring } from '../../src/platform/crypto/keyring.ts';
import {
  addSecret,
  generateLaterSecret,
  generateWorkerSecrets,
  type Runner,
  SecretsSetupError,
  setUpWorkerSecrets,
  vaultEntry,
} from './deploy-secrets.ts';

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly stdin: string | undefined;
}

/** A fake runner: records every call; `answers` maps "command arg0" to a result. */
function fakeRunner(answers: Record<string, { code: number; stdout?: string }> = {}): {
  runner: Runner;
  calls: Call[];
} {
  const calls: Call[] = [];
  const runner: Runner = async (command, args, stdin) => {
    calls.push({ command, args, stdin });
    const key = `${command} ${args.slice(0, 2).join(' ')}`;
    const answer = answers[key] ?? answers[`${command} ${args[0] ?? ''}`];
    return { code: answer?.code ?? 0, stdout: answer?.stdout ?? '' };
  };
  return { runner, calls };
}

const READY = {
  'gh secret list': { code: 0, stdout: '[]' },
  'bw status': { code: 0, stdout: '{"status":"unlocked"}' },
};

describe('generateWorkerSecrets', () => {
  it("produces keys the Worker's own config schema accepts", () => {
    const secrets = generateWorkerSecrets();
    expect(() =>
      parseConfig({
        ENVIRONMENT: 'staging',
        APP_ORIGIN: 'https://app.example',
        SERVICE_MODE: 'open',
        ...secrets,
        // Each is made by a run of its own (D-136).
        NOTES_KEYS: generateLaterSecret('NOTES_KEYS').value,
        VAPID_PRIVATE_KEY: generateLaterSecret('VAPID_PRIVATE_KEY').value,
      }),
    ).not.toThrow();
  });

  it('refuses a random source that repeats a key', () => {
    expect(() => generateWorkerSecrets((size) => Buffer.alloc(size))).toThrow('repeated a key');
  });

  it('gives different keys on every run', () => {
    expect(generateWorkerSecrets()).not.toEqual(generateWorkerSecrets());
  });
});

describe('vaultEntry', () => {
  const secrets = generateWorkerSecrets();

  it('builds a Bitwarden secure note, base64 on stdin, values only in hidden fields', () => {
    const entry = vaultEntry('bw', 'staging', secrets, '2026-12-16');
    expect(entry.command).toBe('bw');
    expect(entry.args).toEqual(['create', 'item']);
    const item = JSON.parse(Buffer.from(entry.stdin, 'base64').toString('utf8')) as {
      name: string;
      fields: { name: string; value: string; type: number }[];
    };
    expect(item.name).toBe('dar-alwaqar staging Worker secrets 2026-12-16');
    expect(item.fields).toEqual([
      { name: 'AUTH_THROTTLE_KEY', value: secrets.AUTH_THROTTLE_KEY, type: 1 },
      { name: 'MFA_TOTP_KEYS', value: secrets.MFA_TOTP_KEYS, type: 1 },
      { name: 'MFA_RECOVERY_KEYS', value: secrets.MFA_RECOVERY_KEYS, type: 1 },
    ]);
  });

  it('builds a 1Password secure note on stdin, values only in concealed fields', () => {
    const entry = vaultEntry('op', 'production', secrets, '2026-12-16');
    expect(entry.command).toBe('op');
    expect(entry.args.join(' ')).not.toMatch(/[A-Za-z0-9+/]{40,}/);
    const item = JSON.parse(entry.stdin) as {
      title: string;
      fields: { label: string; type: string; value: string }[];
    };
    expect(item.title).toBe('dar-alwaqar production Worker secrets 2026-12-16');
    expect(
      item.fields.filter((field) => field.type === 'CONCEALED').map((field) => field.label),
    ).toEqual(['AUTH_THROTTLE_KEY', 'MFA_TOTP_KEYS', 'MFA_RECOVERY_KEYS']);
  });
});

describe('setUpWorkerSecrets', () => {
  const options = {
    environment: 'staging' as const,
    vault: 'bw' as const,
    repository: 'owner/repo',
  };

  it('stores the entry first, then sets each secret through stdin, never argv', async () => {
    const { runner, calls } = fakeRunner(READY);
    const set = await setUpWorkerSecrets({ ...options, runner });
    expect(set).toEqual(['AUTH_THROTTLE_KEY', 'MFA_TOTP_KEYS', 'MFA_RECOVERY_KEYS']);
    const order = calls.map((call) => `${call.command} ${call.args.slice(0, 2).join(' ')}`);
    expect(order).toEqual([
      'gh auth status',
      'gh secret list',
      'bw status',
      'bw create item',
      'gh secret set',
      'gh secret set',
      'gh secret set',
    ]);
    const sets = calls.filter((call) => call.args[0] === 'secret' && call.args[1] === 'set');
    for (const call of sets) {
      expect(call.args).toEqual([
        'secret',
        'set',
        call.args[2],
        '--env',
        'staging',
        '--repo',
        'owner/repo',
      ]);
      expect(call.stdin).toMatch(/^(?:[tr]1:)?[A-Za-z0-9+/]{43}=$/);
    }
    // No call carries a secret value in its arguments.
    const values = sets.map((call) => call.stdin ?? '');
    for (const call of calls) {
      for (const value of values) expect(call.args.join(' ')).not.toContain(value);
    }
  });

  it('works with 1Password', async () => {
    const { runner, calls } = fakeRunner({ 'gh secret list': { code: 0, stdout: '[]' } });
    await setUpWorkerSecrets({ ...options, vault: 'op', runner });
    expect(calls.map((call) => call.command)).toContain('op');
  });

  it('refuses before generating anything when a secret already exists', async () => {
    const { runner, calls } = fakeRunner({
      ...READY,
      'gh secret list': { code: 0, stdout: '[{"name":"MFA_TOTP_KEYS"}]' },
    });
    await expect(setUpWorkerSecrets({ ...options, runner })).rejects.toThrow(
      'staging already has MFA_TOTP_KEYS; refusing to replace them',
    );
    expect(calls.some((call) => call.command === 'bw' && call.args[0] === 'create')).toBe(false);
    expect(calls.some((call) => call.args[1] === 'set')).toBe(false);
  });

  it.each([
    ['gh is not signed in', { ...READY, 'gh auth status': { code: 1 } }, 'gh auth status failed'],
    [
      'the list is not JSON',
      { ...READY, 'gh secret list': { code: 0, stdout: 'x' } },
      'did not answer JSON',
    ],
    [
      'the list is not a list',
      { ...READY, 'gh secret list': { code: 0, stdout: '{}' } },
      'did not answer a list',
    ],
    [
      'Bitwarden is locked',
      { ...READY, 'bw status': { code: 0, stdout: '{"status":"locked"}' } },
      'unlock Bitwarden',
    ],
    [
      'Bitwarden answers garbage',
      { ...READY, 'bw status': { code: 0, stdout: 'x' } },
      'unlock Bitwarden',
    ],
    [
      'the vault refuses the entry',
      { ...READY, 'bw create item': { code: 1 } },
      'storing the entry in the password manager failed',
    ],
  ])('stops before setting any secret when %s', async (_label, answers, message) => {
    const { runner, calls } = fakeRunner(answers);
    await expect(setUpWorkerSecrets({ ...options, runner })).rejects.toThrow(message);
    expect(calls.some((call) => call.args[1] === 'set')).toBe(false);
  });

  it('stops when 1Password is not signed in', async () => {
    const { runner } = fakeRunner({
      'gh secret list': { code: 0, stdout: '[]' },
      'op whoami': { code: 1 },
    });
    await expect(setUpWorkerSecrets({ ...options, vault: 'op', runner })).rejects.toThrow(
      'op whoami',
    );
  });

  it('names the secrets already set when one fails part-way', async () => {
    let sets = 0;
    const runner: Runner = async (command, args) => {
      if (args[0] === 'secret' && args[1] === 'list') return { code: 0, stdout: '[]' };
      if (command === 'bw' && args[0] === 'status')
        return { code: 0, stdout: '{"status":"unlocked"}' };
      if (args[0] === 'secret' && args[1] === 'set') {
        sets += 1;
        return { code: sets === 2 ? 1 : 0, stdout: '' };
      }
      return { code: 0, stdout: '' };
    };
    const failure = setUpWorkerSecrets({ ...options, runner });
    await expect(failure).rejects.toThrow(SecretsSetupError);
    await expect(failure).rejects.toThrow(
      'setting MFA_TOTP_KEYS was not confirmed, so it may be set; already set: AUTH_THROTTLE_KEY. Look which secrets staging has, and delete these there yourself, MFA_TOTP_KEYS included. Only when none of them is left, delete',
    );
  });

  it('reports "none" when the first secret fails', async () => {
    const { runner } = fakeRunner({ ...READY, 'gh secret set': { code: 1 } });
    await expect(setUpWorkerSecrets({ ...options, runner })).rejects.toThrow(
      'setting AUTH_THROTTLE_KEY was not confirmed, so it may be set; already set: none',
    );
  });

  it('refuses a malformed repository', async () => {
    const { runner, calls } = fakeRunner(READY);
    await expect(setUpWorkerSecrets({ ...options, repository: 'x; rm', runner })).rejects.toThrow(
      'owner/name',
    );
    expect(calls).toEqual([]);
  });
});

describe('addSecret', () => {
  const options = {
    environment: 'staging' as const,
    vault: 'bw' as const,
    repository: 'owner/repo',
    today: '2027-01-02',
  };
  const IN_USE = {
    ...READY,
    'gh secret list': {
      code: 0,
      stdout: JSON.stringify(
        ['AUTH_THROTTLE_KEY', 'MFA_TOTP_KEYS', 'MFA_RECOVERY_KEYS'].map((name) => ({ name })),
      ),
    },
  };

  it('adds one secret to an environment in use, and touches no other', async () => {
    const { runner, calls } = fakeRunner(IN_USE);
    await expect(addSecret({ ...options, only: 'NOTES_KEYS', runner })).resolves.toBeUndefined();
    expect(calls.map(({ command, args }) => `${command} ${args.slice(0, 3).join(' ')}`)).toEqual([
      'gh auth status',
      'gh secret list --env',
      'bw status',
      'bw create item',
      'gh secret set NOTES_KEYS',
    ]);
    const value = calls.at(-1)?.stdin ?? '';
    expect(isKeyring(value, 'aes-gcm')).toBe(true);
    for (const { args } of calls) expect(args.join(' ')).not.toContain(value);
    const item = JSON.parse(Buffer.from(calls[3]?.stdin ?? '', 'base64').toString('utf8'));
    expect(item.name).toBe('dar-alwaqar staging NOTES_KEYS 2027-01-02');
    expect(item.notes).toContain('notes-keys.md');
    expect(item.fields).toEqual([{ name: 'NOTES_KEYS', value, type: 1 }]);
  });

  it('refuses one that exists before anything is generated', async () => {
    const { runner, calls } = fakeRunner({
      ...READY,
      'gh secret list': { code: 0, stdout: '[{"name":"NOTES_KEYS"}]' },
    });
    await expect(addSecret({ ...options, only: 'NOTES_KEYS', runner })).rejects.toThrow(
      /staging already has NOTES_KEYS; refusing to replace them.*Check that the password manager holds its entry/,
    );
    expect(calls.map(({ command }) => command)).toEqual(['gh', 'gh']);
  });

  it('keeps the entry until it is certain that the secret was not set', async () => {
    const { runner } = fakeRunner({ ...IN_USE, 'gh secret set': { code: 1 } });
    await expect(addSecret({ ...options, only: 'NOTES_KEYS', runner })).rejects.toThrow(
      "setting NOTES_KEYS was not confirmed, so it may be set. Keep this run's password-manager entry, and look whether staging has NOTES_KEYS. If it has, the entry holds its value: go on with docs/operations/deploy.md as after a normal run. Only if it has not, delete the entry",
    );
  });

  it('sets nothing when the password manager refuses the entry', async () => {
    const { runner, calls } = fakeRunner({ ...IN_USE, 'bw create item': { code: 1 } });
    await expect(addSecret({ ...options, only: 'NOTES_KEYS', runner })).rejects.toThrow(
      'storing the entry',
    );
    expect(calls.some(({ args }) => args[1] === 'set')).toBe(false);
  });

  it('answers the public half of the push key, which belongs to the private one', async () => {
    const { runner, calls } = fakeRunner(IN_USE);
    const publicValue = await addSecret({ ...options, only: 'VAPID_PRIVATE_KEY', runner });
    const d = calls.at(-1)?.stdin ?? '';
    // Beside its private half, and not hidden: the terminal may be closed when it is needed.
    const item = JSON.parse(Buffer.from(calls[3]?.stdin ?? '', 'base64').toString('utf8'));
    expect(item.fields).toEqual([
      { name: 'VAPID_PRIVATE_KEY', value: d, type: 1 },
      { name: 'public key, not secret', value: publicValue, type: 0 },
    ]);
    expect(d).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const point = Buffer.from(publicValue ?? '', 'base64url');
    expect([point.length, point[0]]).toEqual([65, 4]);
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    };
    const data = Buffer.from('synthetic');
    const signature = sign('sha256', data, { key: { ...jwk, d }, format: 'jwk' });
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    expect(verify('sha256', data, key, signature)).toBe(true);
  });

  it('keeps the public half in a 1Password entry too', () => {
    const { stdin } = vaultEntry(
      'op',
      'staging',
      { VAPID_PRIVATE_KEY: 'synthetic-private' },
      '2027-01-02',
      { only: 'VAPID_PRIVATE_KEY', publicValue: 'synthetic-public' },
    );
    expect(JSON.parse(stdin).fields.slice(1)).toEqual([
      {
        id: 'vapid_private_key',
        type: 'CONCEALED',
        label: 'VAPID_PRIVATE_KEY',
        value: 'synthetic-private',
      },
      {
        id: 'public_key',
        type: 'STRING',
        label: 'public key, not secret',
        value: 'synthetic-public',
      },
    ]);
  });

  it('pads a private key that begins with zeros', () => {
    const small = generateLaterSecret('VAPID_PRIVATE_KEY', (size) => {
      const bytes = Buffer.alloc(size);
      bytes[size - 1] = 7;
      return bytes;
    });
    expect(Buffer.from(small.value, 'base64url')).toHaveLength(32);
  });
});
