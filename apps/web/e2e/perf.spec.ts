// Performance evidence (T0.7 plan P4.3): LCP, CLS and the bytes of a cold first load, under
// Lighthouse's slow-4G profile with the CPU slowed 4×, measured in the page. Evidence only, not a
// gate: the gates are the bundle budgets (pnpm budgets); field data comes with T0.8.
import { expect, type Page, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { signIn } from './support/accounts.ts';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

/** Slow 4G as Lighthouse defines it, and a 4× slower CPU, on a cold HTTP cache. */
async function throttle(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

interface Measure {
  readonly lcpMs: number;
  readonly cls: number;
  readonly transferKb: number;
}

function measure(page: Page): Promise<Measure> {
  return page.evaluate(
    () =>
      new Promise<Measure>((resolve) => {
        let lcp = 0;
        let cls = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) lcp = entry.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
          })[]) {
            if (!entry.hadRecentInput) cls += entry.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => {
          const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
          const navigation = performance.getEntriesByType(
            'navigation',
          )[0] as PerformanceNavigationTiming;
          const bytes = [navigation, ...resources].reduce(
            (total, entry) => total + entry.transferSize,
            0,
          );
          resolve({
            lcpMs: Math.round(lcp),
            cls: Math.round(cls * 1000) / 1000,
            transferKb: Math.round(bytes / 100) / 10,
          });
        }, 1500);
      }),
  );
}

function record(name: string, result: Measure): void {
  test.info().annotations.push({ type: 'performance', description: JSON.stringify(result) });
  process.stdout.write(`performance evidence, ${name}: ${JSON.stringify(result)}\n`);
  expect(result.lcpMs).toBeGreaterThan(0);
}

test('the login page, cold, on slow 4G', async ({ page }) => {
  await throttle(page);
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: strings.login.title })).toBeVisible();
  record('login', await measure(page));
});

test('a parent’s home, cold, on slow 4G', async ({ page }) => {
  await signIn(page, 'parent');
  await expect(
    page.getByRole('navigation', { name: strings.shell.navigation }).first(),
  ).toBeVisible();
  await throttle(page);
  await page.goto('/');
  await expect(
    page.getByRole('navigation', { name: strings.shell.navigation }).first(),
  ).toBeVisible();
  record('parent home', await measure(page));
});
