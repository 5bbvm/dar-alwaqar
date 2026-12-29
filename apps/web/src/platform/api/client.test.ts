import { describe, expect, it, vi } from 'vitest';
import { createApi, type SendRequest, type SessionSignal, toFailure } from './client.ts';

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
    expect(await api.login('12345678', 'secret-pass')).toEqual({
      ok: true,
      data: { kind: 'user', user: USER },
    });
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

describe('the second-factor step calls (T0.7b)', () => {
  it('tells an opened step (202) from a session (200), and refuses any other success', async () => {
    const step = { stage: 'verify', factors: ['passkey', 'totp'] };
    expect(await setup(json(202, step)).api.login('12345678', 'x')).toEqual({
      ok: true,
      data: { kind: 'step', step },
    });
    expect(await setup(json(201, USER)).api.login('12345678', 'x')).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });

  it.each([
    ['mfaTotp', '/api/auth/mfa/totp', { code: '123456' }],
    ['mfaPasskeyOptions', '/api/auth/mfa/passkey/options', undefined],
    ['mfaPasskey', '/api/auth/mfa/passkey', { credential: { id: 'c' } }],
    ['mfaCode', '/api/auth/mfa/code', { code: 'ABCD' }],
    ['enrolTotp', '/api/auth/mfa/enroll/totp', undefined],
    ['enrolTotpConfirm', '/api/auth/mfa/enroll/totp/confirm', { code: '123456' }],
    ['enrolPasskeyOptions', '/api/auth/mfa/enroll/passkey/options', undefined],
    ['enrolPasskey', '/api/auth/mfa/enroll/passkey', { credential: { id: 'c' } }],
  ] as const)(
    '%s posts to %s, uncached, and never raises a session signal',
    async (name, path, sent) => {
      const { api, fetchImpl, signals } = setup(json(401, problem(401, 'unauthenticated')));
      const arg = sent === undefined ? undefined : Object.values(sent)[0];
      const result = await (api[name] as (value?: unknown) => Promise<unknown>)(arg);
      expect(result).toMatchObject({
        ok: false,
        failure: { kind: 'problem', code: 'unauthenticated' },
      });
      // A dead step returns to the login form with its own notice, not the session-ended one.
      expect(signals).toEqual([]);
      const request = fetchImpl.mock.calls[0]?.[0] as Request;
      expect(new URL(request.url).pathname).toBe(path);
      expect(request.method).toBe('POST');
      expect(request.cache).toBe('no-store');
      const text = await request.text();
      expect(text === '' ? undefined : JSON.parse(text)).toEqual(sent);
    },
  );

  it('returns a step success body as sent', async () => {
    const progress = { stage: 'enroll', remaining: ['totp'] };
    expect(await setup(json(200, progress)).api.enrolPasskey({} as never)).toEqual({
      ok: true,
      data: progress,
    });
  });

  it('still raises the session signal outside the step', async () => {
    const { api, signals } = setup(json(401, problem(401, 'unauthenticated')));
    await api.me();
    expect(signals).toEqual(['unauthenticated']);
  });
});

describe('the admin security calls (T0.7b)', () => {
  it.each([
    ['admins', 'GET', '/api/admin/admins', undefined],
    ['notices', 'GET', '/api/admin/notices', undefined],
    ['noticesSeen', 'POST', '/api/admin/notices/seen', { upToId: 7 }],
    ['peerReset', 'POST', '/api/admin/mfa/reset', { personId: 'b'.repeat(32) }],
    ['latestBackup', 'GET', '/api/admin/backups/latest', undefined],
    ['downloadBackup', 'POST', '/api/admin/backups/download', { key: 'a key' }],
  ] as const)(
    '%s sends %s %s, uncached, and a 401 ends the session',
    async (name, method, path, sent) => {
      const { api, fetchImpl, signals } = setup(json(401, problem(401, 'unauthenticated')));
      const arg = sent === undefined ? undefined : Object.values(sent)[0];
      await (api[name] as (value?: unknown) => Promise<unknown>)(arg);
      // Signed-in calls: a dead session goes through the app's one session-ended flow.
      expect(signals).toEqual(['unauthenticated']);
      const request = fetchImpl.mock.calls[0]?.[0] as Request;
      expect(new URL(request.url).pathname).toBe(path);
      expect(request.method).toBe(method);
      expect(request.cache).toBe('no-store');
      const text = await request.text();
      expect(text === '' ? undefined : JSON.parse(text)).toEqual(sent);
    },
  );

  it('returns a backup as the bytes sent, and a transfer that breaks off as a failure', async () => {
    const bytes = new Uint8Array([0, 255, 10]);
    const whole = await setup(new Response(bytes)).api.downloadBackup('k');
    if (!whole.ok) throw new Error('not downloaded');
    expect(new Uint8Array(await whole.data.arrayBuffer())).toEqual(bytes);
    const broken = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.error(new Error('the connection broke'));
      },
    });
    expect(await setup(new Response(broken)).api.downloadBackup('k')).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });

  it('stops a download when its caller cancels it', async () => {
    let seen: AbortSignal | undefined;
    const api = createApi(
      'https://app.example',
      () => {},
      async (request) => {
        seen = (request as Request).signal;
        return new Promise<Response>((_, reject) =>
          seen?.addEventListener('abort', () => reject(seen?.reason)),
        );
      },
    );
    const cancel = new AbortController();
    const result = api.downloadBackup('k', cancel.signal);
    await Promise.resolve();
    cancel.abort();
    expect((await result).ok).toBe(false);
    expect(seen?.aborted).toBe(true);
  });

  it('answers a role’s own call with its body, or with null for a 204', async () => {
    const send: SendRequest<unknown> = (client, init) => client.GET('/api/admin/settings', init);
    const settings = { contactPhone: null, groupLink: null, version: 0 };
    expect(await setup(json(200, settings)).api.request(send)).toEqual({
      ok: true,
      data: settings,
    });
    const empty = setup(new Response(null, { status: 204 }));
    expect(await empty.api.request(send)).toEqual({ ok: true, data: null });
  });

  it('returns the reset answer as sent', async () => {
    const reset = { enrolmentCode: 'ABCDE-FGHJK-MNPQR-STVWX-YZ1234', expiresAt: 1 };
    expect(await setup(json(200, reset)).api.peerReset('b'.repeat(32))).toEqual({
      ok: true,
      data: reset,
    });
  });
});
