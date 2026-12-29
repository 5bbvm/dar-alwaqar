import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  API_HEADERS,
  apiProblems,
  headerProblems,
  liveMode,
  modeProblems,
  pageHeaders,
  pageProblems,
  problemCode,
} from './smoke.ts';

const HEADERS_FILE = readFileSync('apps/web/public/_headers', 'utf8');

describe('pageHeaders', () => {
  it('reads the /* rule of the repository _headers file', () => {
    const headers = pageHeaders(HEADERS_FILE);
    expect(headers['content-security-policy']).toContain("require-trusted-types-for 'script'");
    expect(headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(headers['cache-control']).toBe('no-store');
  });

  it('ignores other rules, comments and removals', () => {
    expect(pageHeaders('# c\n/*\n  A: 1\n  ! B\n/x\n  C: 2\n')).toEqual({ a: '1' });
  });

  it('refuses a /* rule with no headers or a malformed line', () => {
    expect(() => pageHeaders('/x\n  A: 1\n')).toThrow('sets no headers');
    expect(() => pageHeaders('/*\n  nonsense\n')).toThrow('has no name');
  });
});

describe('the checks', () => {
  const page = pageHeaders(HEADERS_FILE);
  const okApi = {
    status: 200,
    headers: {
      ...API_HEADERS,
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    },
  };

  it('accepts a healthy API and the build page', () => {
    expect(apiProblems(okApi)).toEqual([]);
    expect(pageProblems({ status: 200, headers: page }, page, 'h', 'h')).toEqual([]);
    expect(pageProblems({ status: 200, headers: page }, page, 'h', null)).toEqual([]);
  });

  it('names a wrong status, a missing header and a changed page, never a value', () => {
    expect(apiProblems({ status: 503, headers: {} })).toEqual(
      expect.arrayContaining([
        '/api/health answered 503, not 200',
        '/api/health: header x-frame-options is missing or differs',
        '/api/health: header content-security-policy is missing or differs',
      ]),
    );
    expect(pageProblems({ status: 200, headers: page }, page, 'injected', 'h')).toEqual([
      '/: index.html differs from the build (an older version is still served, or something was injected at the edge)',
    ]);
    expect(headerProblems('/', { status: 200, headers: { a: 'evil' } }, { a: 'good' })).toEqual([
      '/: header a is missing or differs',
    ]);
  });
});

describe('modeProblems', () => {
  const body = (code: unknown) => new TextEncoder().encode(JSON.stringify({ code }));

  it("accepts each mode's own answer only", () => {
    expect(modeProblems('open', 401, body('unauthenticated'))).toEqual([]);
    expect(modeProblems('closed', 503, body('service_unavailable'))).toEqual([]);
    expect(modeProblems('closed', 401, body('unauthenticated'))).toEqual([
      '/api/auth/me answered 401 unauthenticated, not 503 service_unavailable (the service should be closed)',
    ]);
    expect(modeProblems('open', 503, body('service_unavailable'))).toHaveLength(1);
    expect(modeProblems('closed', 503, body('service_busy'))).toHaveLength(1);
  });

  it('never repeats an unexpected body', () => {
    expect(problemCode(body('x <secret>'))).toBe('no code');
    expect(problemCode(body(7))).toBe('no code');
    expect(problemCode(new TextEncoder().encode('<html>'))).toBe('no code');
  });
});

describe('liveMode', () => {
  const answer = (status: number, code: string) => ({
    status,
    body: new TextEncoder().encode(JSON.stringify({ code })),
  });
  const closed = answer(503, 'service_unavailable');
  const broken = answer(500, 'internal_error');
  /** Answers in turn; null stands for a request with no answer. */
  const asked = (...answers: (typeof closed | null)[]) =>
    liveMode(
      async () => {
        const next = answers.shift();
        if (next === undefined || next === null) throw new Error('no answer');
        return next;
      },
      async () => {},
    );

  it('recognises both modes, and asks again after a failure before it gives up', async () => {
    expect(await asked(closed)).toBe('closed');
    expect(await asked(answer(401, 'unauthenticated'))).toBe('open');
    expect(await asked(null, broken, closed)).toBe('closed');
    expect(await asked(null, null, null, closed)).toBe('unknown');
    expect(await asked(broken, broken, broken)).toBe('unknown');
  });
});
