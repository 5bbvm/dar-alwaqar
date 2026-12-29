import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sha256 } from './artifact.ts';
import { API_HEADERS } from './smoke.ts';
import {
  readCredentials,
  runStagingSuite,
  type SmokeCredentials,
  SYNTHETIC_MEMBER_ID,
} from './staging-suite.ts';
import { totpAt } from './totp.ts';

const ORIGIN = 'https://dar-alwaqar-api-staging.example.workers.dev';
const NOW = 1_797_465_600_000;
/** RFC 6238's published test key, in base32 as an authenticator app takes it. */
const RFC_KEY = [...Buffer.from('12345678901234567890')]
  .map((byte) => byte.toString(2).padStart(8, '0'))
  .join('')
  .replace(/.{5}/g, (bits) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.charAt(Number.parseInt(bits, 2)));
// Synthetic values in the right shapes.
const CREDENTIALS: SmokeCredentials = {
  accessId: `${'a1'.repeat(16)}.access`,
  accessSecret: `cfast_${'bC2'.repeat(16)}`,
  loginCode: '73519462',
  password: 'synthetic smoke phrase',
  totpSecret: RFC_KEY,
};
const STEP_TOKEN = 'synthetic-step-token';
const SESSION_TOKEN = 'synthetic-session-token';
const INDEX = new TextEncoder().encode('<!doctype html><title>synthetic</title>');
const PAGE_HEADERS = { 'x-page': 'yes' };
const ATTRIBUTES = 'Path=/; Secure; HttpOnly';

const problem = (status: number, code: string): Response =>
  Response.json({ status, code, title: CREDENTIALS.password }, { status });

interface Call {
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly init: RequestInit;
  readonly body: unknown;
}
type Override = (call: Call, signedIn: boolean) => Response | undefined;

/** A stand-in for staging behind Access: the same routes, cookies and refusals as the API. */
function staging(override: Override = () => undefined, serviceMode: 'open' | 'closed' = 'open') {
  const calls: Call[] = [];
  let live = false;
  const answer = (call: Call): Response => {
    const signedIn = live && call.headers['cookie'] === `__Host-session=${SESSION_TOKEN}`;
    const replaced = override(call, signedIn);
    if (replaced !== undefined) return replaced;
    switch (call.path) {
      case '/api/health':
        return new Response('{}', {
          headers: { ...API_HEADERS, 'content-security-policy': "default-src 'none'" },
        });
      case '/api/auth/login':
        return new Response('{}', {
          status: 202,
          headers: [
            ['set-cookie', 'CF_Authorization=from-access; Path=/'],
            ['set-cookie', `__Host-mfa=${STEP_TOKEN}; ${ATTRIBUTES}; SameSite=Strict`],
          ],
        });
      case '/api/auth/mfa/totp':
        if (call.headers['cookie'] !== `__Host-mfa=${STEP_TOKEN}`) break;
        live = true;
        return new Response('{}', {
          headers: { 'set-cookie': `__Host-session=${SESSION_TOKEN}; ${ATTRIBUTES}; SameSite=Lax` },
        });
      case '/api/auth/me':
        if (signedIn) return new Response('{}');
        break;
      case '/api/admin/mfa/reset':
        if (signedIn) return problem(404, 'not_found');
        break;
      case '/api/auth/logout':
        live = false;
        return new Response(null, { status: 204 });
      default:
        return new Response(INDEX, { headers: { ...PAGE_HEADERS, 'content-type': 'text/html' } });
    }
    return problem(401, 'unauthenticated');
  };
  const send = (async (url: string, init: RequestInit) => {
    const call: Call = {
      path: url.slice(ORIGIN.length),
      headers: init.headers as Record<string, string>,
      init,
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
    expect(url.startsWith(`${ORIGIN}/`)).toBe(true);
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
  const output: string[] = [];
  const pauses: number[] = [];
  const run = async (): Promise<string> => {
    try {
      await runStagingSuite({
        origin: ORIGIN,
        serviceMode,
        credentials: CREDENTIALS,
        pageHeaders: PAGE_HEADERS,
        indexSha256: sha256(INDEX),
        report: (line) => void output.push(line),
        fetch: send,
        now: () => NOW,
        pause: async (ms) => void pauses.push(ms),
      });
      return 'passed';
    } catch (error) {
      const message = (error as Error).message;
      output.push(message, String((error as Error).stack), String((error as Error).cause));
      return message;
    } finally {
      const secrets = [...Object.values(CREDENTIALS), STEP_TOKEN, SESSION_TOKEN];
      for (const secret of [...secrets, totpAt(CREDENTIALS.totpSecret, NOW)]) {
        expect(output.join('\n')).not.toContain(secret);
      }
    }
  };
  return { calls, output, pauses, run };
}

describe('totpAt', () => {
  // RFC 6238 appendix B, SHA-1, the last six of its eight digits.
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_234_567_890, '005924'],
    [20_000_000_000, '353130'],
  ])('matches the RFC at %i s', (seconds, code) => {
    expect(totpAt(CREDENTIALS.totpSecret, seconds * 1000)).toBe(code);
  });
});

describe('readCredentials', () => {
  const env = {
    SMOKE_ACCESS_ID: CREDENTIALS.accessId,
    SMOKE_ACCESS_SECRET: CREDENTIALS.accessSecret,
    SMOKE_LOGIN_CODE: CREDENTIALS.loginCode,
    SMOKE_PASSWORD: CREDENTIALS.password,
    SMOKE_TOTP_SECRET: CREDENTIALS.totpSecret,
  };
  it('reads the five values', () => {
    expect(readCredentials(env)).toEqual(CREDENTIALS);
  });
  it('reads an Access secret in the format before 2026-08-26', () => {
    const accessSecret = 'b2'.repeat(32);
    expect(readCredentials({ ...env, SMOKE_ACCESS_SECRET: accessSecret })).toEqual({
      ...CREDENTIALS,
      accessSecret,
    });
  });
  it.each([
    `cfast_${'b'.repeat(47)}`,
    `cfast_${'b'.repeat(49)}`,
    `CF-Access-Client-Secret: ${CREDENTIALS.accessSecret}`,
    `${CREDENTIALS.accessSecret}\n`,
    'b'.repeat(48),
  ])('refuses a mispasted Access secret (case %#)', (value) => {
    expect(() => readCredentials({ ...env, SMOKE_ACCESS_SECRET: value })).toThrow(
      /^SMOKE_ACCESS_SECRET is missing or has the wrong shape$/,
    );
  });
  it.each(Object.keys(env))('names only the variable when %s is missing or malformed', (name) => {
    expect(() => readCredentials({ ...env, [name]: undefined })).toThrow(
      `${name} is missing or has the wrong shape`,
    );
    expect(() => readCredentials({ ...env, [name]: 'bad\nvalue' })).toThrow(
      new RegExp(`^${name} is missing or has the wrong shape$`),
    );
  });
});

describe('runStagingSuite', () => {
  it('passes, sends the token only to the origin, and signs out', async () => {
    const { calls, output, run } = staging();
    expect(await run()).toBe('passed');
    expect(output).toHaveLength(8);
    for (const { init, headers } of calls) {
      expect(init.redirect).toBe('manual');
      expect(headers['cf-access-client-id']).toBe(CREDENTIALS.accessId);
      expect(headers['cookie'] ?? '').not.toContain('CF_Authorization');
    }
    const resets = calls.filter((call) => call.path === '/api/admin/mfa/reset');
    expect(resets.map((call) => call.headers['cookie'])).toEqual([
      undefined,
      `__Host-session=${SESSION_TOKEN}`,
    ]);
    for (const { body } of resets) expect(body).toEqual({ personId: SYNTHETIC_MEMBER_ID });
    expect(calls.at(-2)?.path).toBe('/api/auth/logout');
  });

  it('waits while Cloudflare still serves the version before the deploy, and says so', async () => {
    let old = 2;
    const { output, pauses, run } = staging((call) => {
      if (call.path !== '/' || old === 0) return undefined;
      old -= 1;
      return new Response('older', { headers: PAGE_HEADERS });
    });
    expect(await run()).toBe('passed');
    expect(pauses).toEqual([10_000, 10_000]);
    expect(output).toContain('/: the page was wrong at first: 2 more tries');
  });

  it('asks health again after waiting, for the first answer may be the older version’s', async () => {
    let old = true;
    const { run } = staging((call) => {
      if (call.path === '/api/health' && !old) return new Response('{}', { status: 500 });
      if (call.path !== '/' || !old) return undefined;
      old = false;
      return new Response('older', { headers: PAGE_HEADERS });
    });
    expect(await run()).toContain('/api/health answered 500, not 200');
  });

  it('fails when the page is still another one after a minute, and goes no further', async () => {
    const { calls, pauses, run } = staging((call) =>
      call.path === '/' ? new Response('other', { headers: PAGE_HEADERS }) : undefined,
    );
    expect(await run()).toContain('index.html differs from the build');
    expect(pauses).toHaveLength(6);
    expect(new Set(calls.map((call) => call.path))).toEqual(new Set(['/api/health', '/']));
  });

  it('sends only requests the API contract describes', async () => {
    interface Contract {
      paths: Record<string, Record<string, Operation> | undefined>;
      components: { schemas: Record<string, { required?: string[] } | undefined> };
    }
    interface Operation {
      requestBody?: { content: Record<string, { schema: { $ref: string } }> };
    }
    const contract = JSON.parse(readFileSync('apps/api/openapi.json', 'utf8')) as Contract;
    const { calls, run } = staging();
    expect(await run()).toBe('passed');
    const api = calls.filter((call) => call.path.startsWith('/api/'));
    expect(api.length).toBeGreaterThan(0);
    for (const { path, init, body } of api) {
      const operation = contract.paths[path]?.[(init.method ?? 'GET').toLowerCase()];
      expect(operation, path).toBeDefined();
      const reference = operation?.requestBody?.content['application/json']?.schema.$ref;
      const schema = contract.components.schemas[reference?.split('/').at(-1) ?? ''];
      expect(Object.keys((body ?? {}) as object).sort(), path).toEqual(
        [...(schema?.required ?? [])].sort(),
      );
    }
  });

  const on =
    (path: string, response: () => Response): Override =>
    (call) =>
      call.path === path ? response() : undefined;

  it.each<[string, Override, string]>([
    [
      'Access refuses the token',
      on('/api/health', () => new Response(null, { status: 302 })),
      'health: redirected; Cloudflare Access refused the service token',
    ],
    [
      'an API header is missing',
      on('/api/health', () => new Response('{}')),
      '/api/health: header strict-transport-security is missing or differs',
    ],
    [
      'the page was changed at the edge',
      on('/', () => new Response('other', { headers: PAGE_HEADERS })),
      'index.html differs from the build',
    ],
    [
      'the fallback has no security headers',
      on('/smoke/unknown/route', () => new Response(INDEX)),
      'header x-page is missing or differs',
    ],
    [
      'a missing asset answers 404',
      on('/assets/missing-0000.js', () => new Response(null, { status: 404 })),
      'missing asset: answered 404 no code, not 200',
    ],
    [
      'the reset does not need a session',
      on('/api/admin/mfa/reset', () => problem(404, 'not_found')),
      'reset without a session: answered 404 not_found, not 401 unauthenticated',
    ],
    [
      'the password is refused',
      on('/api/auth/login', () => problem(401, 'invalid_credentials')),
      'sign-in: answered 401 invalid_credentials, not 202',
    ],
    [
      'the session cookie is weaker',
      on(
        '/api/auth/mfa/totp',
        () =>
          new Response('{}', {
            headers: { 'set-cookie': `__Host-session=${SESSION_TOKEN}; Path=/; Secure` },
          }),
      ),
      'second factor: __Host-session has the wrong attributes',
    ],
    [
      'the session survives sign-out',
      (call) =>
        call.path === '/api/auth/me' && call.headers['cookie'] !== undefined
          ? new Response('{}')
          : undefined,
      'session after sign-out: answered 200, not 401 unauthenticated',
    ],
  ])('fails when %s', async (_case, override, message) => {
    expect(await staging(override).run()).toContain(message);
  });

  it('only proves the 503 while the service is closed, and never signs in', async () => {
    const closed: Override = (call) =>
      call.path.startsWith('/api/') && call.path !== '/api/health'
        ? problem(503, 'service_unavailable')
        : undefined;
    const { calls, run } = staging(closed, 'closed');
    expect(await run()).toBe('passed');
    expect(calls.some((call) => call.path === '/api/auth/login')).toBe(false);
    expect(await staging(undefined, 'closed').run()).toContain('the service should be closed');
    expect(await staging(closed).run()).toContain('the service should be open');
  });

  it('reports a 500 from the guarded batch, and still signs out', async () => {
    const { calls, run } = staging((call, signedIn) =>
      signedIn && call.path === '/api/admin/mfa/reset' ? problem(500, 'internal_error') : undefined,
    );
    expect(await run()).toBe(
      'reset of a member with no role: answered 500 internal_error, not 404 not_found',
    );
    expect(calls.at(-1)?.path).toBe('/api/auth/logout');
  });

  it('signs out a session whose cookie has the wrong attributes', async () => {
    const { calls, run } = staging((call) =>
      call.path === '/api/auth/mfa/totp'
        ? new Response('{}', {
            headers: { 'set-cookie': `__Host-session=${SESSION_TOKEN}; Path=/; Secure` },
          })
        : undefined,
    );
    expect(await run()).toBe('second factor: __Host-session has the wrong attributes');
    expect(calls.at(-1)?.path).toBe('/api/auth/logout');
    expect(calls.at(-1)?.headers['cookie']).toContain(SESSION_TOKEN);
  });

  it('never shows an unexpected problem code', async () => {
    const { run } = staging(on('/api/auth/login', () => problem(400, `x ${CREDENTIALS.password}`)));
    expect(await run()).toBe('sign-in: answered 400 no code, not 202');
  });
});
