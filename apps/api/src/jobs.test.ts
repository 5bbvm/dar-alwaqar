// The real jobs Worker entry, loaded by workerd with wrangler.jobs.jsonc (D-108).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from './jobs.ts';

describe('the jobs Worker', () => {
  it('holds only its two bindings and its variables', () => {
    const names = Object.keys(env).filter(
      (name) => name !== 'TEST_MIGRATIONS' && !name.startsWith('__VITEST_'),
    );
    expect(names.toSorted()).toEqual([
      'BACKUPS',
      'BACKUP_RECIPIENT',
      'DB',
      'ENVIRONMENT',
      'SERVICE_MODE',
    ]);
  });

  it('writes a backup on its schedule, and refuses any other', async () => {
    await worker.scheduled({ cron: '0 0 * * *' });
    const { objects } = await env.BACKUPS.list({ prefix: 'exports/v1/' });
    expect(objects).toHaveLength(1);
    await expect(worker.scheduled({ cron: '30 0 * * *' })).rejects.toThrow('No job runs');
  });

  it('answers no request: the entry has no other handler', () => {
    expect(Object.keys(worker)).toEqual(['scheduled']);
  });
});
