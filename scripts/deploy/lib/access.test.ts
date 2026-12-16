import { describe, expect, it } from 'vitest';
import { ACCESS_PATHS, AccessError, requireAccess } from './access.ts';

const ORIGIN = 'https://dar-alwaqar-api-staging.example.workers.dev';
const LOGIN = 'https://team.cloudflareaccess.com/cdn-cgi/access/login/x';

const access = (): Response => new Response(null, { status: 302, headers: { location: LOGIN } });

function server(answer: (path: string, attempt: number) => Response) {
  const calls: { path: string; init: RequestInit | undefined }[] = [];
  const delays: number[] = [];
  const send = (async (url: string, init?: RequestInit) => {
    const path = url.slice(ORIGIN.length);
    calls.push({ path, init });
    return answer(path, calls.filter((call) => call.path === path).length);
  }) as typeof fetch;
  return {
    calls,
    delays,
    run: () => requireAccess(ORIGIN, { fetch: send, sleep: async (ms) => void delays.push(ms) }),
  };
}

describe('requireAccess', () => {
  it('asks for the page and the API once each, without following redirects', async () => {
    const { calls, run } = server(access);
    await run();
    expect(calls.map((call) => call.path)).toEqual([...ACCESS_PATHS]);
    for (const { init } of calls) {
      expect(init?.redirect).toBe('manual');
      expect(Object.keys(init?.headers ?? {})).toEqual(['user-agent']);
    }
  });

  it.each([200, 403, 404, 503])('fails at once on a %i without Access', async (status) => {
    const { calls, run } = server(() => new Response(null, { status }));
    await expect(run()).rejects.toThrow(`/ answered ${status} without Cloudflare Access`);
    expect(calls).toHaveLength(1);
  });

  it('fails when only the API is open', async () => {
    const { run } = server((path) =>
      path === '/' ? access() : new Response(null, { status: 200 }),
    );
    await expect(run()).rejects.toThrow('/api/health answered 200 without Cloudflare Access');
  });

  it('retries a request that got no answer, but never past an open one', async () => {
    const down = (): never => {
      throw new TypeError('fetch failed');
    };
    const recovers = server((_path, attempt) => (attempt < 3 ? down() : access()));
    await recovers.run();
    expect(recovers.delays).toEqual([2_000, 5_000, 2_000, 5_000]);
    const opens = server((_path, attempt) =>
      attempt === 1 ? down() : new Response(null, { status: 200 }),
    );
    await expect(opens.run()).rejects.toThrow('answered 200');
    const never = server(down);
    await expect(never.run()).rejects.toThrow(AccessError);
    expect(never.calls).toHaveLength(4);
  });

  it('never reports where a redirect went', async () => {
    const { run } = server(
      () => new Response(null, { status: 302, headers: { location: 'https://secret.example/' } }),
    );
    const error = await run().then(
      () => null,
      (reason: unknown) => reason as Error,
    );
    expect(error?.message).toBe('/ answered 302 without Cloudflare Access');
  });
});
