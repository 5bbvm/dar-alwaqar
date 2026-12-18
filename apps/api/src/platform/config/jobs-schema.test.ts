import { describe, expect, it } from 'vitest';
import { hasBech32Checksum, parseJobsConfig } from './jobs-schema.ts';
import { ConfigError } from './schema.ts';

/** A real classic public key (its private half was discarded): the same one the test Worker uses. */
const RECIPIENT = 'age1qzq4hla2x5z9n2j93glhc5e0wzuwtzwzpesd0lu3zu3qycvtws9qy6rgwu';
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
/** BIP 173's reference encoder, written out here so the test does not reuse the code under test. */
const withChecksum = (hrp: string, data: string): string => {
  const polymod = (values: number[]): number => {
    const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const b = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= gen[i] ?? 0;
    }
    return chk;
  };
  const codes = [...hrp].map((c) => c.charCodeAt(0));
  const values = [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31)];
  const body = [...data].map((c) => CHARSET.indexOf(c));
  const mod = polymod([...values, ...body, 0, 0, 0, 0, 0, 0]) ^ 1;
  const check = Array.from({ length: 6 }, (_, i) => CHARSET[(mod >>> (5 * (5 - i))) & 31]).join('');
  return `${hrp}1${data}${check}`;
};
const valid = { ENVIRONMENT: 'staging', SERVICE_MODE: 'open', BACKUP_RECIPIENT: RECIPIENT };

describe('hasBech32Checksum', () => {
  it('accepts the BIP 173 vectors and refuses a changed character', () => {
    for (const valid of ['a12uel5l', 'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw', RECIPIENT]) {
      expect(hasBech32Checksum(valid)).toBe(true);
    }
    for (const invalid of [
      'a12uel5m',
      'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxx',
      '1qqqqqq',
      'age1b',
    ]) {
      expect(hasBech32Checksum(invalid)).toBe(false);
    }
  });
});

describe('parseJobsConfig', () => {
  it('accepts a public key, and reads unset as none', () => {
    expect(parseJobsConfig({ ...valid, DB: {} })).toEqual({
      environment: 'staging',
      serviceMode: 'open',
      backupRecipient: RECIPIENT,
    });
    const hybrid = withChecksum('age1pq', 'q'.repeat(1946));
    expect(parseJobsConfig({ ...valid, BACKUP_RECIPIENT: hybrid }).backupRecipient).toBe(hybrid);
    expect(parseJobsConfig({ ...valid, BACKUP_RECIPIENT: 'unset' }).backupRecipient).toBeNull();
  });

  it.each([
    undefined,
    '',
    'UNSET',
    `${RECIPIENT}q`,
    `age1${'q'.repeat(58)}`,
    `${RECIPIENT.slice(0, -1)}${RECIPIENT.endsWith('u') ? 'q' : 'u'}`,
    RECIPIENT.toUpperCase(),
    `AGE-SECRET-RECIPIENT-1${'Q'.repeat(58)}`,
  ])('refuses another recipient without printing it (%#)', (recipient) => {
    const parse = () => parseJobsConfig({ ...valid, BACKUP_RECIPIENT: recipient });
    expect(parse).toThrow(ConfigError);
    expect(parse).toThrow(/^Invalid configuration: BACKUP_RECIPIENT \([a-z_]+\)$/);
  });
});
