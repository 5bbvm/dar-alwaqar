import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { API_HEADERS, apiProblems, headerProblems, pageHeaders, pageProblems } from './smoke.ts';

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
      '/: index.html differs from the build (something was injected at the edge)',
    ]);
    expect(headerProblems('/', { status: 200, headers: { a: 'evil' } }, { a: 'good' })).toEqual([
      '/: header a is missing or differs',
    ]);
  });
});
