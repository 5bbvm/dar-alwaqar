// Field Web Vitals (T0.8e, D-109): loaded only after the page, one report when the page is first
// hidden, values rounded and capped, and only a coarse device class.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceOf, startVitals, type VitalsHost } from './vitals.ts';

type Metric = (report: (metric: { value: number }) => void) => void;
let sent: Record<string, unknown>[] = [];

beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response(null, { status: 204 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function fakeHost(readyState: DocumentReadyState = 'complete', phone = true) {
  const listeners: Record<string, (() => void)[]> = {};
  const add = (type: string, listener: () => void) => {
    listeners[type] = [...(listeners[type] ?? []), listener];
  };
  const doc = {
    readyState,
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: add,
  };
  const host = {
    document: doc as unknown as VitalsHost['document'],
    innerWidth: phone ? 390 : 1280,
    matchMedia: () => ({ matches: phone }),
    addEventListener: add,
  } satisfies VitalsHost;
  const fire = (type: string) => {
    for (const listener of listeners[type] ?? []) listener();
  };
  return { host, doc, fire, listeners };
}

function fakeLibrary(values: { lcp?: number; inp?: number; cls?: number }) {
  const metric =
    (value: number | undefined): Metric =>
    (report) => {
      if (value !== undefined) report({ value });
    };
  const load = vi.fn(async () => ({
    onLCP: metric(values.lcp),
    onINP: metric(values.inp),
    onCLS: metric(values.cls),
  }));
  return load as unknown as () => Promise<typeof import('./vitals-lib.ts')>;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('startVitals', () => {
  it('waits for the page to load before loading the library', async () => {
    const { host, fire } = fakeHost('loading');
    const load = fakeLibrary({ lcp: 1000 });
    startVitals(host, () => 'login', load);
    expect(load).not.toHaveBeenCalled();
    fire('load');
    expect(load).toHaveBeenCalledOnce();
  });

  it('sends one rounded, capped report when the page is first hidden', async () => {
    const { host, doc, fire } = fakeHost();
    startVitals(host, () => 'parent', fakeLibrary({ lcp: 1234.6, inp: 90_000, cls: 0.1234 }));
    await settle();
    expect(sent).toEqual([]);
    doc.visibilityState = 'hidden';
    fire('visibilitychange');
    fire('pagehide');
    fire('visibilitychange');
    expect(sent).toEqual([
      { area: 'parent', device: 'phone', lcpMs: 1235, inpMs: 60_000, clsMilli: 123 },
    ]);
  });

  it('sends nothing when no value was measured, or the library failed to load', async () => {
    const empty = fakeHost();
    startVitals(empty.host, () => 'start', fakeLibrary({}));
    await settle();
    empty.fire('pagehide');
    const failing = fakeHost();
    startVitals(
      failing.host,
      () => 'start',
      () => Promise.reject(new TypeError('offline')),
    );
    await settle();
    failing.fire('pagehide');
    expect(sent).toEqual([]);
  });
});

describe('deviceOf', () => {
  it('is "phone" only for a coarse pointer on a narrow screen', () => {
    expect(deviceOf({ innerWidth: 390, matchMedia: () => ({ matches: true }) })).toBe('phone');
    expect(deviceOf({ innerWidth: 1024, matchMedia: () => ({ matches: true }) })).toBe('other');
    expect(deviceOf({ innerWidth: 390, matchMedia: () => ({ matches: false }) })).toBe('other');
  });
});
