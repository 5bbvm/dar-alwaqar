// The real jobs Worker entry, loaded by workerd with wrangler.jobs.jsonc (D-108).
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import worker from './jobs.ts';

/** A cron event, as the runtime hands them to the handler. */
const cron = (expression: string): ScheduledController => ({
  cron: expression,
  scheduledTime: Date.now(),
  noRetry: () => undefined,
});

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
    await env.DB.prepare("INSERT INTO retired_login_codes (code) VALUES ('29999999')").run();
    await worker.scheduled(cron('0 0 * * *'), env);
    const { objects } = await env.BACKUPS.list({ prefix: 'exports/v2/' });
    expect(objects.map(({ key }) => key.slice(key.lastIndexOf('/') + 1))).toEqual([
      'manifest.json',
      'part-0001.age',
    ]);
    await expect(worker.scheduled(cron('30 0 * * *'), env)).rejects.toThrow('No job runs');
  });

  it('runs no job without a binding, and throws every time (D-111)', async () => {
    const { BACKUPS: _left, ...missing } = env;
    // A fresh isolate's module state: the entry caches its bindings, so load a new copy.
    vi.resetModules();
    const fresh = (await import('./jobs.ts')).default;
    await expect(fresh.scheduled(cron('0 0 * * *'), missing)).rejects.toThrow(
      'BACKUPS (binding_missing)',
    );
    await expect(fresh.scheduled(cron('0 0 * * *'), env)).rejects.toThrow(
      'BACKUPS (binding_missing)',
    );
  });

  it('answers no request: the entry has no other handler', () => {
    expect(Object.keys(worker)).toEqual(['scheduled']);
  });
});
