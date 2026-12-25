// The web app's error reports (T0.8e, D-109): closed values only, never a message; five a page, each
// kind and name once; errors of other origins dropped; failed requests sorted apart.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installErrorReports,
  type ReportHost,
  resetReportsForTest,
  sendErrorReport,
  setReportArea,
} from './report.ts';

const SECRET = 'synthetic-child-name-marker';
let sent: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  resetReportsForTest();
  sent = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(null, { status: 204 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bodies = () =>
  sent.map(({ init }) => JSON.parse(String(init.body)) as Record<string, unknown>);

describe('sendErrorReport', () => {
  it('posts the kind, a listed name, the area and the release, and nothing of the error', () => {
    // The built page's entry script, as Vite names it (happy-dom would try to load a real one).
    const entry = { src: 'https://app.test/assets/index-Ab3_-x9Z.js' } as HTMLScriptElement;
    const query = vi.spyOn(document, 'querySelector').mockReturnValue(entry);
    setReportArea('teacher');
    sendErrorReport('render', new TypeError(SECRET));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('/api/reports/error');
    expect(sent[0]?.init).toMatchObject({
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
    });
    expect(bodies()).toEqual([
      { kind: 'render', name: 'TypeError', area: 'teacher', release: 'Ab3_-x9Z' },
    ]);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
    expect(query).toHaveBeenCalledWith('script[type="module"][src]');
  });

  it('names an unlisted error, or a thrown value, "other", and the release null when unknown', () => {
    class ChildRecordError extends Error {
      override name = SECRET;
    }
    sendErrorReport('rejection', new ChildRecordError('x'));
    sendErrorReport('uncaught', SECRET);
    expect(bodies()).toEqual([
      { kind: 'rejection', name: 'other', area: 'start', release: null },
      { kind: 'uncaught', name: 'other', area: 'start', release: null },
    ]);
  });

  it('sends each kind and name once, and five at most', () => {
    for (let i = 0; i < 3; i += 1) sendErrorReport('render', new TypeError('a'));
    sendErrorReport('render', new RangeError('a'));
    sendErrorReport('uncaught', new TypeError('a'));
    sendErrorReport('rejection', new TypeError('a'));
    sendErrorReport('chunk', new Error('a'));
    sendErrorReport('network', new TypeError('a'));
    sendErrorReport('render', new SyntaxError('a'));
    expect(sent).toHaveLength(5);
  });

  it('never throws, whatever fetch does', () => {
    vi.stubGlobal('fetch', () => {
      throw new TypeError('refused');
    });
    expect(() => sendErrorReport('render', new Error('a'))).not.toThrow();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect(() => sendErrorReport('uncaught', new Error('a'))).not.toThrow();
  });
});

describe('installErrorReports', () => {
  function host() {
    const listeners: Record<string, (event: never) => void> = {};
    const target: ReportHost = {
      location: { origin: 'https://app.test' },
      addEventListener: ((type: string, listener: (event: never) => void) => {
        listeners[type] = listener;
      }) as ReportHost['addEventListener'],
    };
    return { target, listeners };
  }

  it("reports the app's own uncaught errors, and drops those of other origins", () => {
    const { target, listeners } = host();
    installErrorReports(target);
    const error = listeners['error'] as (event: Partial<ErrorEvent>) => void;
    error({ filename: 'chrome-extension://abc/inject.js', error: new TypeError('x') });
    error({ filename: 'https://app.test.evil.example/a.js', error: new TypeError('x') });
    error({ filename: '', error: new TypeError('x') });
    expect(sent).toHaveLength(0);
    error({ filename: 'https://app.test/assets/index-Ab3_-x9Z.js', error: new TypeError('x') });
    expect(bodies()).toEqual([expect.objectContaining({ kind: 'uncaught', name: 'TypeError' })]);
  });

  it('sorts failed requests apart from other rejections', () => {
    const { target, listeners } = host();
    installErrorReports(target);
    const rejection = listeners['unhandledrejection'] as (
      event: Partial<PromiseRejectionEvent>,
    ) => void;
    rejection({ reason: new TypeError('Failed to fetch') });
    rejection({ reason: new TypeError('Load failed') });
    rejection({ reason: new RangeError('bad') });
    expect(bodies()).toEqual([
      expect.objectContaining({ kind: 'network', name: 'TypeError' }),
      expect.objectContaining({ kind: 'rejection', name: 'RangeError' }),
    ]);
  });

  it('listens once, however often it is called (StrictMode, a second render)', () => {
    const { target } = host();
    const spy = vi.spyOn(target, 'addEventListener');
    installErrorReports(target);
    installErrorReports(target);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
