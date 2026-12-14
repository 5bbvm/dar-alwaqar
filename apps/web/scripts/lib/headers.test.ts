import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  effectiveHeaders,
  HeadersFileError,
  parseCsp,
  parseHeadersFile,
  patternMatches,
} from './headers.ts';

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const RULES = parseHeadersFile(read('../../public/_headers'));
const headersOf = (path: string) => effectiveHeaders(RULES, path);

const SECURITY = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'x-xss-protection': '0',
};
const HTML_PATHS = ['/', '/login', '/some/deep/route', '/index.html'];
const ALL_PATHS = [
  ...HTML_PATHS,
  '/assets/index-abc.js',
  '/assets/waqar-arabic-400.woff2',
  '/sw.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
];

describe('the web app headers file (plan R5, S10)', () => {
  it('sends every security header on every path, each once', () => {
    for (const path of ALL_PATHS) {
      const headers = headersOf(path);
      for (const [name, value] of Object.entries(SECURITY)) {
        expect(headers.get(name), `${path} ${name}`).toBe(value);
      }
      expect(headers.get('content-security-policy'), path).toBeDefined();
      expect(headers.get('permissions-policy'), path).toBeDefined();
    }
  });

  it('never caches pages, so the back/forward cache cannot keep a signed-in page (V6)', () => {
    for (const path of HTML_PATHS) expect(headersOf(path).get('cache-control')).toBe('no-store');
  });

  it('caches each kind of file as intended, with one Cache-Control value', () => {
    expect(headersOf('/assets/index-abc.js').get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(headersOf('/sw.js').get('cache-control')).toBe('no-cache');
    expect(headersOf('/manifest.webmanifest').get('cache-control')).toBe('no-cache');
    expect(headersOf('/icons/icon-192.png').get('cache-control')).toBe('public, max-age=86400');
  });

  describe('the Content-Security-Policy', () => {
    const csp = parseCsp(headersOf('/').get('content-security-policy') ?? '');

    it('allows only the app itself, and nothing inline or evaluated', () => {
      expect(csp.get('default-src')).toEqual(["'none'"]);
      for (const directive of [
        'script-src',
        'style-src',
        'img-src',
        'font-src',
        'connect-src',
        'manifest-src',
        'worker-src',
      ]) {
        expect(csp.get(directive), directive).toEqual(["'self'"]);
      }
      const all = [...csp.values()].flat().join(' ');
      expect(all).not.toMatch(/unsafe-|data:|blob:|https?:|\*/);
    });

    it('refuses framing, base changes, plugins and native form posts (S10)', () => {
      for (const directive of ['base-uri', 'form-action', 'frame-ancestors', 'object-src']) {
        expect(csp.get(directive), directive).toEqual(["'none'"]);
      }
    });

    it('requires Trusted Types, with the one service-worker policy (R6)', () => {
      expect(csp.get('require-trusted-types-for')).toEqual(["'script'"]);
      expect(csp.get('trusted-types')).toEqual(['dar-sw']);
    });

    it('is the same on every path', () => {
      const policies = new Set(
        ALL_PATHS.map((path) => headersOf(path).get('content-security-policy')),
      );
      expect(policies.size).toBe(1);
    });
  });

  it('denies every listed browser feature but passkeys, for this origin only (S10, T0.7b)', () => {
    const features = (headersOf('/').get('permissions-policy') ?? '')
      .split(',')
      .map((f) => f.trim());
    expect(features.length).toBeGreaterThan(10);
    const passkeys = ['publickey-credentials-create=(self)', 'publickey-credentials-get=(self)'];
    for (const feature of features) {
      if (!passkeys.includes(feature)) expect(feature).toMatch(/^[a-z-]+=\(\)$/);
    }
    for (const feature of passkeys) expect(features).toContain(feature);
  });
});

describe('the build files that are never served (plan S17)', () => {
  it('ignores Vite’s manifest folder', () => {
    const lines = read('../../public/.assetsignore')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));
    expect(lines).toEqual(['.vite']);
  });
});

describe('the page itself', () => {
  it('has no inline script or style, which the policy would block', () => {
    const html = read('../../index.html');
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
    for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) expect(tag).toMatch(/\ssrc=/);
  });
});

describe('parseHeadersFile and effectiveHeaders', () => {
  it('joins a repeated header and removes one with "!"', () => {
    const rules = parseHeadersFile(
      ['/*', '  X-A: 1', '  X-B: 1', '/x/*', '  X-A: 2', '  ! X-B', '  # note'].join('\n'),
    );
    expect(Object.fromEntries(effectiveHeaders(rules, '/x/y'))).toEqual({ 'x-a': '1, 2' });
    expect(Object.fromEntries(effectiveHeaders(rules, '/y'))).toEqual({ 'x-a': '1', 'x-b': '1' });
  });

  it('refuses malformed files', () => {
    expect(() => parseHeadersFile('  X-A: 1')).toThrow(HeadersFileError);
    expect(() => parseHeadersFile('assets\n  X-A: 1')).toThrow(HeadersFileError);
    expect(() => parseHeadersFile('/*\n  no colon here')).toThrow(HeadersFileError);
  });

  it('matches "*" across slashes and nothing else loosely', () => {
    expect(patternMatches('/assets/*', '/assets/a/b.js')).toBe(true);
    expect(patternMatches('/sw.js', '/swxjs')).toBe(false);
    expect(patternMatches('/sw.js', '/sw.js')).toBe(true);
  });

  it('refuses a policy that names a directive twice', () => {
    expect(() => parseCsp("script-src 'self'; script-src 'none'")).toThrow(HeadersFileError);
  });
});
