import { describe, expect, it } from 'vitest';
import { createLogger } from '../observability/logger.ts';
import { loadConfig } from './load.ts';
import { ConfigError, parseConfig, parseVars } from './schema.ts';

const SECRET = 'S3CRET-value-never-logged';
/** 32 bytes of a fixed pattern: a test value, not a key (real keys are generated per run). */
const pattern = (start: number): string =>
  btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, index) => index + start)));
const KEY = pattern(65);
const TOTP_KEY = pattern(97);
const RECOVERY_KEY = pattern(129);
const NOTES_KEY = pattern(161);
const base64url = (key: string): string =>
  key.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const PUSH_KEY = base64url(pattern(33));
const GOOD = {
  ENVIRONMENT: 'production',
  APP_ORIGIN: 'https://app.example.com',
  SERVICE_MODE: 'open',
  AUTH_THROTTLE_KEY: KEY,
  MFA_TOTP_KEYS: `t1:${TOTP_KEY}`,
  MFA_RECOVERY_KEYS: `r1:${RECOVERY_KEY}`,
  NOTES_KEYS: `n1:${NOTES_KEY}`,
  VAPID_PRIVATE_KEY: PUSH_KEY,
};

function configErrorOf(env: unknown): ConfigError {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError');
}

describe('parseConfig', () => {
  it.each(['development', 'staging', 'production'] as const)('accepts %s', (environment) => {
    const appOrigin =
      environment === 'development' ? 'http://localhost:8787' : 'https://a.example.com';
    expect(parseConfig({ ...GOOD, ENVIRONMENT: environment, APP_ORIGIN: appOrigin })).toEqual({
      environment,
      appOrigin,
      serviceMode: 'open',
      authThrottleKey: KEY,
      mfaTotpKeys: `t1:${TOTP_KEY}`,
      mfaRecoveryKeys: `r1:${RECOVERY_KEY}`,
      notesKeys: `n1:${NOTES_KEY}`,
      vapidPrivateKey: PUSH_KEY,
    });
  });

  it('ignores other keys (bindings and unrelated vars)', () => {
    expect(parseConfig({ ...GOOD, DB: {}, OTHER: 'x' }).environment).toBe('production');
  });

  it('names every missing key without any value', () => {
    expect(configErrorOf({}).issues).toEqual([
      { path: 'ENVIRONMENT', code: 'invalid_value' },
      { path: 'APP_ORIGIN', code: 'invalid_type' },
      { path: 'SERVICE_MODE', code: 'invalid_value' },
      { path: 'AUTH_THROTTLE_KEY', code: 'invalid_type' },
      { path: 'MFA_TOTP_KEYS', code: 'invalid_type' },
      { path: 'MFA_RECOVERY_KEYS', code: 'invalid_type' },
      { path: 'NOTES_KEYS', code: 'invalid_type' },
      { path: 'VAPID_PRIVATE_KEY', code: 'invalid_type' },
    ]);
  });

  it('never includes a malformed value in the error', () => {
    const error = configErrorOf({ ...GOOD, ENVIRONMENT: SECRET });
    expect(error.message).toBe('Invalid configuration: ENVIRONMENT (invalid_value)');
    expect(JSON.stringify(error.issues)).not.toContain(SECRET);
  });

  it.each(['Open', 'paused', '', undefined])('refuses the service mode %s', (mode) => {
    const error = configErrorOf({ ...GOOD, SERVICE_MODE: mode });
    expect(error.issues).toEqual([{ path: 'SERVICE_MODE', code: 'invalid_value' }]);
  });

  it('reports a non-object environment at the root', () => {
    expect(configErrorOf(undefined).message).toContain('(root) (invalid_type)');
  });

  it.each([
    ['a path', 'https://app.example.com/x'],
    ['a trailing slash', 'https://app.example.com/'],
    ['a wrong scheme', 'ftp://app.example.com'],
    ['text', SECRET],
    ['plain http outside development', 'http://app.example.com'],
    ['localhost outside development', 'https://localhost'],
    ['a localhost subdomain outside development', 'https://app.localhost'],
    ['an IPv4 host outside development', 'https://192.0.2.10'],
    ['an IPv6 host outside development', 'https://[2001:db8::1]'],
    ['a single-label host outside development', 'https://intranet'],
  ])('rejects an APP_ORIGIN with %s', (_label, origin) => {
    const error = configErrorOf({ ...GOOD, APP_ORIGIN: origin });
    expect(error.issues.map((issue) => issue.path)).toEqual(['APP_ORIGIN']);
    expect(JSON.stringify(error.issues)).not.toContain(SECRET);
  });

  it.each([
    ['too short', btoa('short')],
    ['not base64', `${SECRET}!`],
    ['bad length', `${KEY}A`],
    ['bad padding alphabet', `${KEY.slice(0, -1)}=!==`],
  ])('rejects an AUTH_THROTTLE_KEY that is %s', (_label, key) => {
    const error = configErrorOf({ ...GOOD, AUTH_THROTTLE_KEY: key });
    expect(error.issues).toEqual([{ path: 'AUTH_THROTTLE_KEY', code: 'custom' }]);
  });

  it.each([
    ['MFA_TOTP_KEYS', 'a bare key without an ID', KEY],
    ['MFA_TOTP_KEYS', 'a key that is not 32 bytes', `t1:${btoa('x'.repeat(48))}`],
    ['MFA_TOTP_KEYS', 'text', SECRET],
    ['MFA_RECOVERY_KEYS', 'a short key', `r1:${btoa('x'.repeat(31))}`],
    ['MFA_RECOVERY_KEYS', 'a duplicate key ID', `r1:${KEY},r1:${KEY}`],
    ['NOTES_KEYS', 'a bare key without an ID', KEY],
    ['NOTES_KEYS', 'a short key', `n1:${btoa('x'.repeat(31))}`],
    ['VAPID_PRIVATE_KEY', 'a short key', base64url(btoa('x'.repeat(31)))],
    ['VAPID_PRIVATE_KEY', 'padding', `${PUSH_KEY}=`],
    ['VAPID_PRIVATE_KEY', 'the number zero', base64url(btoa('\0'.repeat(32)))],
    ['VAPID_PRIVATE_KEY', 'a number outside the curve', base64url(btoa('\xff'.repeat(32)))],
  ])('rejects a %s with %s, naming only the path', (path, _label, value) => {
    const error = configErrorOf({ ...GOOD, [path]: value });
    expect(error.issues).toEqual([{ path, code: 'custom' }]);
    expect(error.message).not.toContain(value);
  });
});

describe('key separation', () => {
  it.each([
    ['a TOTP key reused as a recovery key', { MFA_RECOVERY_KEYS: `r1:${TOTP_KEY}` }],
    ['the throttle key reused as a TOTP key', { MFA_TOTP_KEYS: `t1:${KEY}` }],
    [
      'an older recovery key equal to the throttle key',
      { MFA_RECOVERY_KEYS: `r2:${RECOVERY_KEY},r1:${KEY}` },
    ],
    ['a TOTP key reused for the notes', { NOTES_KEYS: `n1:${TOTP_KEY}` }],
    [
      'an older notes key equal to a recovery key',
      { NOTES_KEYS: `n2:${NOTES_KEY},n1:${RECOVERY_KEY}` },
    ],
    ['the throttle key reused for the push', { VAPID_PRIVATE_KEY: base64url(KEY) }],
    ['one key twice in a ring under two IDs', { MFA_TOTP_KEYS: `t2:${TOTP_KEY},t1:${TOTP_KEY}` }],
  ])('refuses %s, naming no value', (_label, override) => {
    const error = configErrorOf({ ...GOOD, ...override });
    expect(error.issues).toEqual([{ path: 'MFA_KEYS_SEPARATE', code: 'custom' }]);
    for (const key of [KEY, TOTP_KEY, RECOVERY_KEY, NOTES_KEY, base64url(KEY)])
      expect(error.message).not.toContain(key);
  });
});

describe('parseVars', () => {
  it('validates the plain vars without the secrets', () => {
    expect(
      parseVars({
        ENVIRONMENT: 'staging',
        APP_ORIGIN: 'https://s.example.com',
        SERVICE_MODE: 'closed',
      }),
    ).toEqual({
      environment: 'staging',
      appOrigin: 'https://s.example.com',
    });
  });

  it('rejects invalid vars with paths only', () => {
    expect(() =>
      parseVars({ ENVIRONMENT: 'staging', APP_ORIGIN: SECRET, SERVICE_MODE: 'open' }),
    ).toThrow(ConfigError);
  });
});

describe('loadConfig', () => {
  it('logs config_invalid with paths only, then rethrows', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    expect(() => loadConfig({ ...GOOD, ENVIRONMENT: SECRET }, logger)).toThrow(ConfigError);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      level: 'error',
      event: 'config_invalid',
      issues: [{ path: 'ENVIRONMENT', code: 'invalid_value' }],
    });
    expect(lines[0]).not.toContain(SECRET);
  });

  it('returns the configuration when it is valid', () => {
    const logger = createLogger({ minLevel: 'info', sink: () => {} });
    expect(loadConfig(GOOD, logger).environment).toBe('production');
  });

  it('rethrows unexpected errors without logging them as configuration errors', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    const hostile = {
      get ENVIRONMENT(): string {
        throw new RangeError('boom');
      },
    };
    expect(() => loadConfig(hostile, logger)).toThrow(RangeError);
    expect(lines).toEqual([]);
  });
});
