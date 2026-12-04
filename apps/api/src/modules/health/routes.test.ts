// Access matrix (DoD): health is public by design. It needs no credentials and returns no data.
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { declaredRoutes, routeKey } from '../../platform/http/define-route.ts';
import { NO_DB_DEPS } from '../../testing/deps.ts';

const app = createApp({ environment: 'production' }, NO_DB_DEPS, { logSink: () => {} });

describe('GET /api/health', () => {
  it('is declared public', () => {
    expect(declaredRoutes().get(routeKey('get', '/api/health'))).toBe('public');
  });

  it('allows an anonymous caller and reveals nothing beyond liveness', async () => {
    const res = await app.request('https://api.test/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('ignores credentials: a caller with any token gets the same answer', async () => {
    const res = await app.request('https://api.test/api/health', {
      headers: { Authorization: 'Bearer anything', Cookie: 'session=anything' },
    });
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
