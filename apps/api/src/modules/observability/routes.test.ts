// The web app's reports (T0.8e, D-109): closed lists only, a small body, a limit per address and kind,
// the same 204 whatever happens, and no database at all (the deps' database throws on any call).
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import type { ErrorKind, ErrorSource } from '../../platform/observability/error-counter.ts';
import { NO_DB_DEPS } from '../../testing/deps.ts';
import { send } from '../../testing/harness.ts';
import { REPORT_BODY_LIMIT_BYTES } from './model.ts';

const ERROR = { kind: 'uncaught', name: 'TypeError', area: 'login', release: 'Ab3_-x9Z' };
const VITALS = { area: 'teacher', device: 'phone', lcpMs: 2100, inpMs: 180, clsMilli: 40 };

function setup() {
  const keys: string[] = [];
  const counted: [ErrorSource, ErrorKind][] = [];
  const lines: string[] = [];
  const limiter = {
    denied: false,
    async limit({ key }: { readonly key: string }) {
      keys.push(key);
      return { success: !limiter.denied };
    },
  };
  const app = createApp(
    {
      ...NO_DB_DEPS,
      reportIpLimiter: limiter,
      errors: { count: (source, kind) => counted.push([source, kind]) },
    },
    { logSink: (_level, line) => lines.push(line) },
  );
  const events = () =>
    lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(({ event }) => String(event).startsWith('browser.'));
  return { app, keys, counted, events, limiter };
}

const ip = (address: string) => ({ headers: { 'cf-connecting-ip': address } });

describe('POST /api/reports/error', () => {
  it('logs the closed values, counts them, and answers 204 without a database', async () => {
    const t = setup();
    const response = await send(t.app, '/api/reports/error', { body: ERROR, ...ip('203.0.113.7') });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(t.keys).toEqual(['error:203.0.113.7']);
    expect(t.counted).toEqual([['browser', 'uncaught']]);
    expect(t.events()).toEqual([
      expect.objectContaining({ event: 'browser.error', ...ERROR, level: 'warn' }),
    ]);
  });

  it('logs a network failure but never counts it towards an alert', async () => {
    const t = setup();
    const body = { ...ERROR, kind: 'network' };
    expect((await send(t.app, '/api/reports/error', { body })).status).toBe(204);
    expect(t.counted).toEqual([]);
    expect(t.events()).toHaveLength(1);
    expect(t.keys).toEqual(['error:unknown']);
  });

  it('drops a report over the limit with the same 204, unlogged and uncounted', async () => {
    const t = setup();
    t.limiter.denied = true;
    expect((await send(t.app, '/api/reports/error', { body: ERROR })).status).toBe(204);
    expect(t.counted).toEqual([]);
    expect(t.events()).toEqual([]);
  });

  it.each([
    ['a message', { ...ERROR, message: 'Cannot read properties of a child record' }],
    ['a stack', { ...ERROR, stack: 'at x (https://app.test/a.js:1:1)' }],
    ['an unknown kind', { ...ERROR, kind: 'other' }],
    ['an unknown name', { ...ERROR, name: 'MyError' }],
    ['a path as area', { ...ERROR, area: '/admin/people/1' }],
    ['a long release', { ...ERROR, release: 'abcdefghi' }],
    ['a release with a dot', { ...ERROR, release: 'abc.efgh' }],
    ['no release', { kind: 'render', name: 'other', area: 'admin' }],
    ['an array', [ERROR]],
  ])('refuses %s with 400, unlogged and uncounted', async (_name, body) => {
    const t = setup();
    expect((await send(t.app, '/api/reports/error', { body })).status).toBe(400);
    expect(t.counted).toEqual([]);
    expect(t.events()).toEqual([]);
  });

  it('refuses a body over the cap with 413 before reading it', async () => {
    const t = setup();
    const body = { ...ERROR, pad: 'x'.repeat(REPORT_BODY_LIMIT_BYTES) };
    expect((await send(t.app, '/api/reports/error', { body })).status).toBe(413);
    expect(t.keys).toEqual([]);
  });

  it('refuses a cross-origin report (CSRF, D-080)', async () => {
    const t = setup();
    const response = await send(t.app, '/api/reports/error', {
      body: ERROR,
      origin: 'https://elsewhere.test',
    });
    expect(response.status).toBe(403);
    expect(t.keys).toEqual([]);
  });
});

describe('POST /api/reports/vitals', () => {
  it('logs the values at info, counts nothing, and answers 204', async () => {
    const t = setup();
    const response = await send(t.app, '/api/reports/vitals', {
      body: VITALS,
      ...ip('203.0.113.7'),
    });
    expect(response.status).toBe(204);
    expect(t.keys).toEqual(['vitals:203.0.113.7']);
    expect(t.counted).toEqual([]);
    expect(t.events()).toEqual([
      expect.objectContaining({ event: 'browser.vitals', ...VITALS, level: 'info' }),
    ]);
  });

  it('takes a report with only some of the values', async () => {
    const t = setup();
    const body = { area: 'start', device: 'other', lcpMs: 900 };
    expect((await send(t.app, '/api/reports/vitals', { body })).status).toBe(204);
  });

  it.each([
    ['a fraction', { ...VITALS, lcpMs: 1.5 }],
    ['a negative value', { ...VITALS, inpMs: -1 }],
    ['an LCP over a minute', { ...VITALS, lcpMs: 60_001 }],
    ['a CLS over the cap', { ...VITALS, clsMilli: 10_001 }],
    ['a finer device', { ...VITALS, device: 'Pixel 7' }],
    ['a URL', { ...VITALS, url: 'https://app.test/parent/child/1' }],
  ])('refuses %s with 400', async (_name, body) => {
    const t = setup();
    expect((await send(t.app, '/api/reports/vitals', { body })).status).toBe(400);
    expect(t.events()).toEqual([]);
  });

  it('keeps its own limit apart from the error reports', async () => {
    const t = setup();
    await send(t.app, '/api/reports/vitals', { body: VITALS, ...ip('198.51.100.2') });
    await send(t.app, '/api/reports/error', { body: ERROR, ...ip('198.51.100.2') });
    expect(t.keys).toEqual(['vitals:198.51.100.2', 'error:198.51.100.2']);
  });
});
