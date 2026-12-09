import { describe, expect, it, vi } from 'vitest';
import { createApi, type SessionSignal, toFailure } from './client.ts';

const ORIGIN = 'http://localhost:8787';
const USER = {
  personId: 'a'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'parent',
  roles: ['parent'],
  mustChangePassword: false,
} as const;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status < 300 ? 'application/json' : 'application/problem+json',
      ...headers,
    },
  });
const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'x',
  status,
  code,
  requestId: 'f'.repeat(32),
  ...extra,
});

function setup(response: Response | Error) {
  const signals: SessionSignal[] = [];
  const fetchImpl = vi.fn(async (_request: Request) => {
    if (response instanceof Error) throw response;
    return response;
  });
  const api = createApi(ORIGIN, (signal) => signals.push(signal), fetchImpl as typeof fetch);
  return { api, signals, fetchImpl };
}

describe('the API wrapper', () => {
  it('returns the user on success and sends a same-origin, uncached request', async () => {
    const { api, fetchImpl } = setup(json(200, USER));
    expect(await api.login('12345678', 'secret-pass')).toEqual({ ok: true, data: USER });
    const request = fetchImpl.mock.calls[0]?.[0] as Request;
    expect(request.url).toBe(`${ORIGIN}/api/auth/login`);
    expect(request.method).toBe('POST');
    expect(request.cache).toBe('no-store');
    expect(request.credentials).toBe('same-origin');
    expect(await request.json()).toEqual({ code: '12345678', password: 'secret-pass' });
  });

  it('reports wrong credentials without a session signal', async () => {
    const { api, signals } = setup(json(401, problem(401, 'invalid_credentials')));
    const result = await api.login('12345678', 'x');
    expect(result).toEqual({
      ok: false,
      failure: {
        kind: 'problem',
        status: 401,
        code: 'invalid_credentials',
        requestId: 'f'.repeat(32),
        retryAfterSeconds: undefined,
        issues: [],
      },
    });
    expect(signals).toEqual([]);
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'password_change_required'],
  ] as const)('signals %d %s to the app', async (status, code) => {
    const { api, signals } = setup(json(status, problem(status, code)));
    await api.me();
    expect(signals).toEqual([code]);
  });

  it('reads Retry-After on a throttled answer', async () => {
    const { api } = setup(json(429, problem(429, 'too_many_attempts'), { 'retry-after': '240' }));
    const result = await api.login('12345678', 'x');
    expect(
      !result.ok && result.failure.kind === 'problem' && result.failure.retryAfterSeconds,
    ).toBe(240);
  });

  it('keeps only the password issues it knows', async () => {
    const body = problem(422, 'password_rejected', {
      issues: [
        { path: 'newPassword', code: 'too_short' },
        { path: 'newPassword', code: 'a_newer_issue' },
        'junk',
      ],
    });
    const { api } = setup(json(422, body));
    const result = await api.changePassword('short');
    expect(!result.ok && result.failure.kind === 'problem' && result.failure.issues).toEqual([
      'too_short',
    ]);
  });

  it('never trusts an unknown problem code', async () => {
    const { api } = setup(json(409, problem(409, 'a_newer_code')));
    const result = await api.switchRole('teacher');
    expect(!result.ok && result.failure.kind === 'problem' && result.failure.code).toBeUndefined();
  });

  it('treats an empty success answer as success and a missing body as a failure', async () => {
    expect(await setup(new Response(null, { status: 204 })).api.logout()).toEqual({
      ok: true,
      data: null,
    });
    expect(await setup(new Response(null, { status: 200 })).api.reauth('x')).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });

  it('turns a network error or a foreign error page into a network failure', async () => {
    expect(await setup(new TypeError('offline')).api.me()).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
    const html = new Response('<html>bad gateway</html>', { status: 502 });
    expect(await setup(html).api.me()).toEqual({ ok: false, failure: { kind: 'network' } });
  });

  it('ignores a malformed Retry-After and request ID', () => {
    const response = new Response(null, { status: 429, headers: { 'retry-after': 'soon' } });
    expect(toFailure(response, { status: 429, code: 'too_many_attempts', requestId: 7 })).toEqual({
      kind: 'problem',
      status: 429,
      code: 'too_many_attempts',
      requestId: undefined,
      retryAfterSeconds: undefined,
      issues: [],
    });
  });
});
