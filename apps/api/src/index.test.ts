// The real Worker entry, loaded by workerd with the wrangler.jsonc configuration.
import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('Worker entry', () => {
  it('serves health with valid configuration', async () => {
    const res = await exports.default.fetch('https://api.test/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('runs the scheduled jobs (D-107)', async () => {
    const entry = exports.default as unknown as {
      scheduled(event: { cron: string }): Promise<void>;
    };
    for (const cron of ['*/5 * * * *', '30 0 * * *']) {
      await expect(entry.scheduled({ cron })).resolves.toBeUndefined();
    }
  });
});
