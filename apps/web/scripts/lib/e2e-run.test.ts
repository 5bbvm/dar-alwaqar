import { describe, expect, it } from 'vitest';
import {
  credentialSecrets,
  devEnv,
  E2E_ORIGIN,
  leakedSecrets,
  localEnv,
  newRunSecrets,
  secretValues,
  stopCommand,
} from './e2e-run.ts';

describe('devEnv (plan S2)', () => {
  it('serves the app on its one origin with the run’s own keys', () => {
    expect(E2E_ORIGIN).toBe('http://localhost:8787');
    expect(
      devEnv({ throttleKey: 'k', totpKey: 't', recoveryKey: 'r', notesKey: 'n', pushKey: 'p' }),
    ).toBe(
      'ENVIRONMENT=development\nAPP_ORIGIN=http://localhost:8787\nAUTH_THROTTLE_KEY=k\n' +
        'MFA_TOTP_KEYS=t1:t\nMFA_RECOVERY_KEYS=r1:r\nNOTES_KEYS=n1:n\nVAPID_PRIVATE_KEY=p\n',
    );
  });

  it('makes five separate 32-byte keys, fresh for every run, and checks the log for each', () => {
    const first = newRunSecrets();
    const keys = secretValues(first);
    expect(keys).toHaveLength(5);
    expect(new Set(keys).size).toBe(5);
    for (const key of keys) expect(Buffer.from(key, 'base64')).toHaveLength(32);
    expect(secretValues(newRunSecrets())).not.toContain(first.throttleKey);
    const key = (text: string) => /AUTH_THROTTLE_KEY=(.+)/.exec(text)?.[1] ?? '';
    expect(key(devEnv())).not.toBe(key(devEnv()));
  });
});

describe('stopCommand', () => {
  it('ends the whole process tree on each platform', () => {
    expect(stopCommand('win32', 42)).toEqual({
      kind: 'taskkill',
      args: ['/T', '/F', '/PID', '42'],
    });
    expect(stopCommand('linux', 42)).toEqual({ kind: 'group', pid: -42 });
  });

  it('refuses a missing process', () => {
    expect(() => stopCommand('linux', 0)).toThrow('no server process');
    expect(() => stopCommand('win32', Number.NaN)).toThrow('no server process');
  });
});

describe('localEnv', () => {
  it('drops every Cloudflare account, token and environment setting, and keeps the rest', () => {
    expect(
      localEnv({
        PATH: '/bin',
        CLOUDFLARE_ENV: 'production',
        CLOUDFLARE_API_TOKEN: 'x',
        CLOUDFLARE_ACCOUNT_ID: 'y',
        cf_api_key: 'z',
        HOME: '/home',
      }),
    ).toEqual({ PATH: '/bin', HOME: '/home' });
  });
});

describe('leakedSecrets and credentialSecrets (review P4 item 13)', () => {
  it('counts the secrets found in the server output, ignoring values too short to judge', () => {
    const secrets = credentialSecrets(
      JSON.stringify({
        student: { loginCode: '48217730', password: 'synthetic-pass-1', roles: ['student'] },
        parent: { loginCode: '51240093', password: 'synthetic-pass-2', roles: ['parent'] },
      }),
    );
    expect(secrets).toEqual(['synthetic-pass-1', 'synthetic-pass-2']);
    expect(leakedSecrets('ready on 127.0.0.1:8787', [...secrets, 'key-abc'])).toBe(0);
    expect(leakedSecrets('synthetic-pass-2 with key-abc', [...secrets, 'key-abc', 'abc'])).toBe(2);
  });
});
