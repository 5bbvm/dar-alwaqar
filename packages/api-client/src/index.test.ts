import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './index.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createApiClient', () => {
  it('uses the global fetch by default', async () => {
    const seen: Request[] = [];
    vi.stubGlobal('fetch', async (input: Request) => {
      seen.push(input);
      return Response.json({ status: 'ok' });
    });
    const { data } = await createApiClient('https://app.test').GET('/api/health');
    expect(data).toEqual({ status: 'ok' });
    expect(seen[0]?.url).toBe('https://app.test/api/health');
  });

  it('calls the typed health route on the same origin', async () => {
    const seen: Request[] = [];
    const fake = (async (input: Request) => {
      seen.push(input);
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const client = createApiClient('https://app.test', fake);
    const { data, error } = await client.GET('/api/health');
    expect(error).toBeUndefined();
    expect(data).toEqual({ status: 'ok' });
    expect(seen[0]?.url).toBe('https://app.test/api/health');
    expect(seen[0]?.credentials).toBe('same-origin');
  });

  it('surfaces problem responses as typed errors', async () => {
    const problem = {
      type: 'about:blank',
      title: 'Not found',
      status: 404,
      code: 'not_found',
      requestId: 'a'.repeat(32),
    };
    const fake = (async () =>
      new Response(JSON.stringify(problem), {
        status: 404,
        headers: { 'Content-Type': 'application/problem+json' },
      })) as typeof fetch;
    const { data, error } = await createApiClient('https://app.test', fake).GET('/api/health');
    expect(data).toBeUndefined();
    expect(error).toEqual(problem);
  });
});
