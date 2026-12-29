// What the browser did during a step that has failed rarely, and only in CI, printed only when the
// test fails, so a failure explains itself. Paths and statuses only, never a body.
import type { BrowserContext, Page, Request, Response } from '@playwright/test';

/** Asking for the workers' state never takes longer, so the test's own error and clean-up stand. */
const OBSERVE_TIMEOUT_MS = 3000;

function path(url: string): string {
  return URL.canParse(url) ? new URL(url).pathname : url;
}

/** The workers' state, asked from another page: the stuck one may not answer. */
async function observe(context: BrowserContext): Promise<string> {
  const observer = await context.newPage();
  await observer.goto('/icons/icon-192.png');
  return observer.evaluate(async () => {
    const found = await navigator.serviceWorker.getRegistration();
    const state = (worker?: ServiceWorker | null) => worker?.state ?? 'none';
    return `active ${state(found?.active)}, waiting ${state(found?.waiting)}`;
  });
}

/** Runs one step; when it fails, prints the API calls and code files of it, and the page's alerts. */
export async function withRequestTrail<T>(page: Page, step: () => Promise<T>): Promise<T> {
  const start = Date.now();
  const lines: string[] = [];
  const note = (request: Request, text: string) => {
    const address = path(request.url());
    if (!/^\/(api|assets)\//.test(address)) return;
    lines.push(`  ${Date.now() - start} ms: ${request.method()} ${address} ${text}`);
  };
  const sent = (request: Request) => note(request, 'sent');
  const answered = (response: Response) => note(response.request(), String(response.status()));
  const failed = (request: Request) => note(request, request.failure()?.errorText ?? 'failed');
  page.on('request', sent);
  page.on('response', answered);
  page.on('requestfailed', failed);
  try {
    return await step();
  } catch (error) {
    process.stdout.write(`Request trail:\n${lines.join('\n')}\n`);
    // A page that hangs must not hide the step's own error.
    const limit = new Promise<string[]>((resolve) => {
      setTimeout(() => resolve(['no answer in time']), OBSERVE_TIMEOUT_MS);
    });
    const read = page
      .getByRole('alert')
      .allTextContents()
      .catch(() => ['no answer from the page']);
    const alerts = await Promise.race([read, limit]);
    process.stdout.write(`Alerts on the page: ${JSON.stringify(alerts)}\n`);
    throw error;
  } finally {
    page.off('request', sent);
    page.off('response', answered);
    page.off('requestfailed', failed);
  }
}

/** Records navigations and worker changes from now on; the result prints them and never rejects. */
export function handoverTrail(page: Page): () => Promise<void> {
  const start = Date.now();
  const lines: string[] = [];
  const note = (text: string) => lines.push(`  ${Date.now() - start} ms: ${text}`);
  const context = page.context();
  context.on('request', (request) => {
    if (!request.isNavigationRequest() && path(request.url()) !== '/sw.js') return;
    note(`request ${path(request.url())}${request.serviceWorker() ? ' from the worker' : ''}`);
  });
  context.on('requestfinished', (request) => {
    if (request.isNavigationRequest()) note(`answered ${path(request.url())}`);
  });
  context.on('requestfailed', (request) => {
    note(`failed ${path(request.url())}: ${request.failure()?.errorText ?? 'unknown'}`);
  });
  context.on('serviceworker', () => note('a worker started'));
  page.on('framenavigated', (frame) => note(`navigated to ${path(frame.url())}`));
  page.on('load', () => note('load'));

  return async () => {
    // Printed first, so nothing that hangs below can lose it.
    process.stdout.write(`Handover trail:\n${lines.join('\n')}\n`);
    const limit = new Promise<string>((resolve) => {
      setTimeout(() => resolve('no answer in time'), OBSERVE_TIMEOUT_MS);
    });
    // The context closes the observer's page with the test, so nothing waits for that here.
    const states = observe(context).catch((error: unknown) => `no answer: ${String(error)}`);
    process.stdout.write(`Workers after the failure: ${await Promise.race([states, limit])}\n`);
  };
}
