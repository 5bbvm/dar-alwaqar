// What the browser did during a handover to a new version, printed only when the test fails. The
// handover has failed rarely, and only in CI, so a failure must explain itself.
import type { Page } from '@playwright/test';

/** Records navigations and worker changes from now on; the result prints them. */
export function handoverTrail(page: Page): () => Promise<void> {
  const start = Date.now();
  const lines: string[] = [];
  const note = (text: string) => lines.push(`${Date.now() - start} ms: ${text}`);
  const path = (url: string) => new URL(url).pathname;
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
    // Another page asks: the stuck one may not answer.
    const observer = await context.newPage();
    const states = async () => {
      await observer.goto('/icons/icon-192.png', { timeout: 5000 });
      return observer.evaluate(async () => {
        const found = await navigator.serviceWorker.getRegistration();
        const state = (worker?: ServiceWorker | null) => worker?.state ?? 'none';
        return `active ${state(found?.active)}, waiting ${state(found?.waiting)}`;
      });
    };
    note(await states().catch((error: unknown) => `the workers did not answer: ${String(error)}`));
    await observer.close();
    process.stdout.write(`Handover trail:\n${lines.map((line) => `  ${line}`).join('\n')}\n`);
  };
}
