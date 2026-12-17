import { describe, expect, it } from 'vitest';
import { parseJobsConfig } from './jobs-schema.ts';
import { ConfigError } from './schema.ts';

const KEY = `age1${'q'.repeat(58)}`;
const valid = { ENVIRONMENT: 'staging', SERVICE_MODE: 'open', BACKUP_RECIPIENT: KEY };

describe('parseJobsConfig', () => {
  it('accepts a public key, and reads unset as none', () => {
    expect(parseJobsConfig({ ...valid, DB: {} })).toEqual({
      environment: 'staging',
      serviceMode: 'open',
      backupRecipient: KEY,
    });
    const hybrid = `age1pq1${'q'.repeat(1952)}`;
    expect(parseJobsConfig({ ...valid, BACKUP_RECIPIENT: hybrid }).backupRecipient).toBe(hybrid);
    expect(parseJobsConfig({ ...valid, BACKUP_RECIPIENT: 'unset' }).backupRecipient).toBeNull();
  });

  it.each([
    undefined,
    '',
    'UNSET',
    `${KEY}q`,
    KEY.toUpperCase(),
    `AGE-SECRET-KEY-1${'Q'.repeat(58)}`,
  ])('refuses another recipient without printing it (%#)', (recipient) => {
    const parse = () => parseJobsConfig({ ...valid, BACKUP_RECIPIENT: recipient });
    expect(parse).toThrow(ConfigError);
    expect(parse).toThrow(/^Invalid configuration: BACKUP_RECIPIENT \([a-z_]+\)$/);
  });
});
