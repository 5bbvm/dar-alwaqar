// The web app's error reports (T0.8e, D-109): to our own API, closed lists only. Never a message, a
// stack, an address or an ID, so nothing personal leaves the page. At most a few per page load, each
// kind and name once, and a failed send is dropped: reporting must never add load or loops.

import type { ErrorReport, VitalsReport } from '../api/client.ts';

export type ReportArea = ErrorReport['area'];
export type ReportKind = ErrorReport['kind'];
type ReportName = ErrorReport['name'];

const NAMES: readonly ReportName[] = [
  'TypeError',
  'ReferenceError',
  'RangeError',
  'SyntaxError',
  'ChunkLoadError',
];
const MAX_REPORTS = 5;

/** Network failures as browsers word them; read to sort the report, never sent. */
const NETWORK_FAILURE = /failed to fetch|load failed|networkerror|network request failed/i;

let area: ReportArea = 'start';
const sent = new Set<string>();

/** The screen family now shown. */
export const currentReportArea = (): ReportArea => area;

/** Sets the screen family now shown; the app calls it as the session changes. */
export function setReportArea(next: ReportArea): void {
  area = next;
}

/** The entry script's content hash names the release; null when it cannot be read. */
function release(doc: Document | undefined): string | null {
  const src = doc?.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '';
  return /-([A-Za-z0-9_-]{8})\.js$/.exec(src)?.[1] ?? null;
}

/** A POST that may outlive the page, without retries or a result. */
export function sendReport(path: '/api/reports/error', body: ErrorReport): void;
export function sendReport(path: '/api/reports/vitals', body: VitalsReport): void;
export function sendReport(path: string, body: ErrorReport | VitalsReport): void {
  try {
    void fetch(path, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch {
    // A browser without fetch, or a refused keepalive: nothing to do.
  }
}

const nameOf = (error: unknown): ReportName =>
  NAMES.find((name) => error instanceof Error && error.name === name) ?? 'other';

export function sendErrorReport(kind: ReportKind, error: unknown): void {
  const name = nameOf(error);
  const key = `${kind}:${name}`;
  if (sent.has(key) || sent.size >= MAX_REPORTS) return;
  sent.add(key);
  sendReport('/api/reports/error', {
    kind,
    name,
    area,
    release: release(globalThis.document),
  });
}

const isNetworkFailure = (error: unknown): boolean =>
  error instanceof TypeError && NETWORK_FAILURE.test(error.message);

/** The parts of a window the listeners use. */
export interface ReportHost {
  readonly location: { readonly origin: string };
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  addEventListener(
    type: 'unhandledrejection',
    listener: (event: PromiseRejectionEvent) => void,
  ): void;
}

let installed = false;

/**
 * Listens for errors nothing caught. Errors from other origins (browser extensions, injected scripts)
 * and errors without a source are not the app's: they are dropped. Installed once per page.
 */
export function installErrorReports(host: ReportHost): void {
  if (installed) return;
  installed = true;
  host.addEventListener('error', (event) => {
    if (!event.filename?.startsWith(`${host.location.origin}/`)) return;
    sendErrorReport('uncaught', event.error);
  });
  host.addEventListener('unhandledrejection', (event) => {
    sendErrorReport(isNetworkFailure(event.reason) ? 'network' : 'rejection', event.reason);
  });
}

/** Tests only: forget what was sent and installed. */
export function resetReportsForTest(): void {
  sent.clear();
  installed = false;
  area = 'start';
}
