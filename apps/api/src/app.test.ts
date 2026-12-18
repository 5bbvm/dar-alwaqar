import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { NO_DB_DEPS, TEST_APP_ORIGIN } from './testing/deps.ts';
import { SECRET_MARKER, testModule } from './testing/test-modules.ts';

const lines: string[] = [];
/** What the error counter received (D-109). */
const counted: string[] = [];
const app = createApp(
  { ...NO_DB_DEPS, errors: { count: (source, kind) => counted.push(`${source}:${kind}`) } },
  {
    extraModules: [testModule],
    logSink: (_level, line) => lines.push(line),
  },
);

// Every request is same-origin unless a test says otherwise (the CSRF check, D-080).
async function call(path: string, init?: RequestInit): Promise<Response> {
  return app.request(`https://api.test${path}`, {
    ...init,
    headers: { Origin: TEST_APP_ORIGIN, ...(init?.headers as Record<string, string> | undefined) },
  });
}

function lastLog(): Record<string, unknown> {
  return JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-xss-protection': '0',
};

function expectExactHeaders(res: Response, contentType: string): void {
  const names = [...res.headers.keys()].filter((name) => name !== 'content-length').sort();
  expect(names).toEqual(
    [...Object.keys(SECURITY_HEADERS), 'content-type', 'permissions-policy', 'x-request-id'].sort(),
  );
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(res.headers.get(name), name).toBe(value);
  }
  expect(res.headers.get('permissions-policy')).toMatch(/^(?:[a-z-]+=\(\)(?:, |$))+$/);
  expect(res.headers.get('content-type')).toContain(contentType);
}

async function expectProblem(res: Response, status: number, code: string): Promise<unknown> {
  expect(res.status).toBe(status);
  expectExactHeaders(res, 'application/problem+json');
  const body = (await res.json()) as Record<string, unknown>;
  expect(body).toMatchObject({ type: 'about:blank', status, code });
  expect(body['requestId']).toBe(res.headers.get('x-request-id'));
  return body;
}

const json = (body: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body,
});

describe('health', () => {
  it('answers 200 with the exact header set', async () => {
    const res = await call('/api/health');
    expect(res.status).toBe(200);
    expectExactHeaders(res, 'application/json');
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});

describe('problem responses', () => {
  it('returns 404 problem+json for unknown API paths', async () => {
    await expectProblem(await call('/api/nope'), 404, 'not_found');
  });

  it('returns 404 problem+json with the same headers outside /api', async () => {
    await expectProblem(await call('/index.php'), 404, 'not_found');
  });

  it('returns 404 for a known path with the wrong method (no 405, D-060)', async () => {
    await expectProblem(await call('/api/health', { method: 'DELETE' }), 404, 'not_found');
  });

  it('returns 400 for malformed JSON', async () => {
    await expectProblem(await call('/api/test/echo', json('{"name":')), 400, 'malformed_request');
  });

  it('returns 400 with issue paths and codes only, never the received value', async () => {
    const res = await call('/api/test/echo', json(JSON.stringify({ name: SECRET_MARKER })));
    const body = await expectProblem(res, 400, 'validation_failed');
    expect(body).toMatchObject({ issues: [{ path: 'name', code: 'too_big' }] });
    expect(JSON.stringify(body)).not.toContain(SECRET_MARKER);
  });

  it('rejects a request with no body, because bodies are always required', async () => {
    const res = await call('/api/test/echo', { method: 'POST' });
    expect([400, 415]).toContain(res.status);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
  });

  it('returns 415 for the wrong media type', async () => {
    const res = await call('/api/test/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'name=x',
    });
    await expectProblem(res, 415, 'unsupported_media_type');
  });

  it('returns 413 for a declared oversize body', async () => {
    const body = JSON.stringify({ name: 'x'.repeat(100_001) });
    await expectProblem(await call('/api/test/echo', json(body)), 413, 'payload_too_large');
  });

  it('returns 413 for a streamed oversize body without Content-Length', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(10_000));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 15) controller.close();
        else {
          sent += 1;
          controller.enqueue(chunk);
        }
      },
    });
    const req = new Request('https://api.test/api/test/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEST_APP_ORIGIN },
      body: stream,
    });
    expect(req.headers.get('content-length')).toBeNull();
    await expectProblem(await app.request(req), 413, 'payload_too_large');
    expect(lastLog()).toMatchObject({ route: null, status: 413 });
  });

  it('accepts a valid body', async () => {
    const res = await call('/api/test/echo', json(JSON.stringify({ name: 'ok' })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'ok' });
  });

  it('turns a crash into a generic 500 that leaks nothing', async () => {
    const res = await call('/api/test/fail/crash');
    const body = await expectProblem(res, 500, 'internal_error');
    const text = JSON.stringify(body) + JSON.stringify([...res.headers]);
    expect(text).not.toContain(SECRET_MARKER);
    expect(text).not.toMatch(/TypeError|at |hono|zod/);
  });
});

describe('cross-origin requests', () => {
  it('never sends CORS headers, for a simple request or a preflight', async () => {
    const origin = { Origin: 'https://evil.test' };
    const simple = await call('/api/health', { headers: origin });
    const preflight = await call('/api/health', {
      method: 'OPTIONS',
      headers: { ...origin, 'Access-Control-Request-Method': 'POST' },
    });
    for (const res of [simple, preflight]) {
      expect([...res.headers.keys()].filter((name) => name.startsWith('access-control-'))).toEqual(
        [],
      );
    }
    expect(preflight.status).toBe(404);
  });
});

describe('request IDs and logs', () => {
  it('generates a fresh ID and ignores a forged X-Request-Id', async () => {
    const forged = 'f'.repeat(32);
    const res = await call('/api/health', { headers: { 'X-Request-Id': forged } });
    const id = res.headers.get('x-request-id');
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(id).not.toBe(forged);
    expect(lines.join('\n')).not.toContain(forged);
  });

  it('writes one allowlisted access line per request, with the trace', async () => {
    const before = lines.length;
    const res = await call(`/api/health?token=${SECRET_MARKER}`, {
      headers: {
        Authorization: `Bearer ${SECRET_MARKER}`,
        'User-Agent': SECRET_MARKER,
        'cf-ray': '0123456789abcdef-AMM',
      },
    });
    expect(lines.length).toBe(before + 1);
    const id = res.headers.get('x-request-id');
    expect(lastLog()).toEqual({
      level: 'info',
      requestId: id,
      correlationId: id,
      causationId: null,
      origin: 'http',
      event: 'request_completed',
      method: 'GET',
      route: '/api/health',
      status: 200,
      durationMs: expect.any(Number) as unknown,
      ray: '0123456789abcdef-AMM',
    });
    expect(lines.slice(before).join('\n')).not.toContain(SECRET_MARKER);
  });

  it('drops a malformed ray ID and logs unmatched routes without the raw path', async () => {
    await call(`/api/${SECRET_MARKER}`, { headers: { 'cf-ray': `not-a-ray ${SECRET_MARKER}` } });
    expect(lastLog()).toMatchObject({ route: null, status: 404, ray: null });
    expect(lines.at(-1)).not.toContain(SECRET_MARKER);
  });

  it('logs a crash with the class and frames, never the message or body', async () => {
    const before = lines.length;
    await call('/api/test/fail/crash');
    const logged = lines.slice(before).map((line) => JSON.parse(line) as Record<string, unknown>);
    const failure = logged.find((line) => line['event'] === 'request_failed');
    expect(failure).toMatchObject({ level: 'error', errorName: 'TypeError' });
    expect(Array.isArray(failure?.['frames'])).toBe(true);
    expect(lines.slice(before).join('\n')).not.toContain(SECRET_MARKER);
  });

  it('logs nothing from a rejected body', async () => {
    const before = lines.length;
    await call(
      '/api/test/echo',
      json(JSON.stringify({ name: `${SECRET_MARKER}${'x'.repeat(30)}` })),
    );
    expect(lines.slice(before).join('\n')).not.toContain(SECRET_MARKER);
  });
});

describe('no runtime contract or docs (D-059)', () => {
  it.each(['/api/openapi.json', '/api/doc', '/api/docs', '/openapi.json'])(
    '%s is 404',
    async (path) => {
      expect((await call(path)).status).toBe(404);
    },
  );
});

describe('error mapping', () => {
  it('maps an AppError to its own status and code', async () => {
    await expectProblem(await call('/api/test/fail/app-error'), 404, 'not_found');
  });

  it('counts every 500 once, and never a refusal the app chose (D-109)', async () => {
    counted.length = 0;
    await call('/api/test/fail/app-error');
    await call('/api/nowhere');
    expect(counted).toEqual([]);
    await call('/api/test/fail/crash');
    await call('/api/test/fail/string');
    expect(counted).toEqual(['api:request_failed', 'api:request_failed']);
  });

  it('turns an HTTPException with an unmapped status into a logged 500, ignoring its message', async () => {
    const before = lines.length;
    const res = await call('/api/test/fail/http-401');
    const body = await expectProblem(res, 500, 'internal_error');
    expect(JSON.stringify(body)).not.toContain(SECRET_MARKER);
    expect(lines.slice(before).join('\n')).not.toContain(SECRET_MARKER);
    expect(lines.slice(before).some((line) => line.includes('"request_failed"'))).toBe(true);
  });

  it('handles a thrown non-Error value without leaking it', async () => {
    const before = lines.length;
    const res = await call('/api/test/fail/string');
    await expectProblem(res, 500, 'internal_error');
    expect(lines.slice(before).join('\n')).not.toContain(SECRET_MARKER);
    expect(lines.slice(before).some((line) => line.includes('"NonErrorThrown"'))).toBe(true);
  });

  it('validates path parameters through the same hook', async () => {
    const body = await expectProblem(await call('/api/test/fail/other'), 400, 'validation_failed');
    expect(body).toMatchObject({ issues: [{ path: 'kind', code: 'invalid_value' }] });
  });
});
