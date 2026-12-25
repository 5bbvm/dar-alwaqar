// Temporary diagnosis of the update handover; never merged.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { strings } from '../src/platform/i18n/strings.ts';
import { signIn } from './support/accounts.ts';
import { afterRestart } from './support/server.ts';
import { navigation } from './support/shell.ts';

const PRE = `(()=>{const L=[];const say=(x)=>{L.push(Date.now()+' '+x);caches.open('zz').then(c=>c.put('/zz',new Response(L.join('|'))))};const add=self.addEventListener.bind(self);self.addEventListener=(t,h)=>add(t,(e)=>{say(t+' start'+(t==='fetch'?' '+e.request.mode+' '+new URL(e.request.url).pathname:''));const w=e.waitUntil.bind(e);e.waitUntil=(p)=>w(Promise.resolve(p).then(()=>say(t+' waited'),(x)=>say(t+' FAILED '+x)));if(e.respondWith){const r=e.respondWith.bind(e);e.respondWith=(p)=>r(p.then((v)=>{say('answered '+new URL(e.request.url).pathname);return v}))}if(e.preloadResponse)e.preloadResponse.then((v)=>say('preload '+(v?v.status:'none')),(x)=>say('preload FAILED '+x));h(e)});})();`;
const worker = new URL('../dist/sw.js', import.meta.url);
for (let n = 0; n < 130; n += 1)
  test(`diag ${n}`, async ({ page }) => {
    const original = readFileSync(worker, 'utf8');
    const t0 = Date.now();
    const log: string[] = [];
    const note = (text: string) => log.push(`${Date.now() - t0} ${text}`);
    page.context().on('request', (r) => {
      if (r.isNavigationRequest() || r.url().includes('sw.js'))
        note(`req ${r.method()} ${r.url()} sw=${r.serviceWorker() !== null}`);
    });
    page.context().on('requestfinished', (r) => {
      if (r.isNavigationRequest()) note(`fin ${r.url()}`);
    });
    page.context().on('requestfailed', (r) => note(`FAILED ${r.url()} ${r.failure()?.errorText}`));
    page.on('framenavigated', (f) => note(`navigated ${f.url()}`));
    page.on('load', () => note('load'));
    page.on('console', (m) => {
      if (m.text().startsWith('D ')) note(m.text());
    });
    await page.exposeFunction('diagNote', note);
    await page.addInitScript(() => {
      navigator.serviceWorker?.addEventListener('controllerchange', () => {
        (Reflect.get(window, 'diagNote') as (text: string) => void)('controllerchange');
      });
    });
    try {
      await page.goto('/login');
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await page.reload();
      await signIn(page, 'student');
      await expect(navigation(page)).toBeVisible();
      await afterRestart(() =>
        writeFileSync(worker, `${PRE}\n${original}\n// diag ${Date.now()}\n`),
      );
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.ready).update();
      });
      await expect(page.getByText(strings.pwa.updateReady)).toBeVisible();
      const state = () =>
        page.evaluate(async () => {
          const r = await navigator.serviceWorker.ready;
          return JSON.stringify({
            path: location.pathname,
            w: r.waiting?.state ?? null,
            i: r.installing?.state ?? null,
            a: r.active?.state ?? null,
            same: r.active === navigator.serviceWorker.controller,
          });
        });
      note(`before ${await state()}`);
      const loaded = page.waitForEvent('load', { timeout: 6000 }).then(
        () => true,
        () => false,
      );
      await navigation(page).getByRole('link').nth(1).click();
      note('clicked');
      const ok = await loaded;
      const after = await Promise.race([
        state().catch((e: unknown) => `evaluate failed ${String(e).slice(0, 90)}`),
        new Promise<string>((r) => setTimeout(() => r('evaluate hangs'), 2000)),
      ]);
      note(`after ok=${ok} ${after}`);
      const inner = await page
        .evaluate(async () => (await (await caches.match('/zz'))?.text()) ?? 'none')
        .catch(() => 'x');
      note(
        `SW\n   ${inner
          .split('|')
          .map((l) => `${Number(l.slice(0, 13)) - t0}${l.slice(13)}`)
          .join('\n   ')}`,
      );
      if (!ok) {
        const again = page.waitForEvent('load', { timeout: 8000 }).then(
          () => true,
          () => false,
        );
        await page
          .evaluate(async () => {
            await (await navigator.serviceWorker.getRegistration())?.unregister();
            setTimeout(() => location.assign('/results'), 0);
          })
          .catch(() => undefined);
        note(`escape by unregister: ${await again}`);
      }
      process.stdout.write(
        `RUN ${n} ok=${ok}\n${ok ? log.filter((l) => / load$|controllerchange/.test(l)).join(' ; ') : log.join('\n')}\n`,
      );
    } finally {
      await afterRestart(() => writeFileSync(worker, original));
    }
  });
