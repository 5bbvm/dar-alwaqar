// What the browser did during a handover to a new version, printed only when the test fails. The
// handover has failed rarely, and only in CI, so a failure must explain itself.
import type { BrowserContext, Page } from '@playwright/test';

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
