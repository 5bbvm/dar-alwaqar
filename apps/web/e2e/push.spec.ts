// A push in the real browser (T3.2, D-144): the worker shows the one fixed text, whatever arrives. Signed out, so that
// no address is asked from a push service.
import { expect, test } from '@playwright/test';

test('a push shows the fixed text and nothing that it carries', async ({ page, context }) => {
  await page.goto('/login');
  const { origin } = new URL(page.url());
  await context.grantPermissions(['notifications'], { origin });
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  const [worker] = context.serviceWorkers();
  if (worker === undefined) throw new Error('no service worker');
  // Chrome without a window does not list what it shows, so the worker notes what it asked for.
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      shown: unknown[];
      registration: ServiceWorkerRegistration;
    };
    scope.shown = [];
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.registration.showNotification = async (title, options) => {
      await show(title, options);
      scope.shown.push([title, options?.body]);
    };
  });
  const session = await context.newCDPSession(page);
  const registered = new Promise<string>((resolve) => {
    session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const [first] = registrations;
      if (first !== undefined) resolve(first.registrationId);
    });
  });
  await session.send('ServiceWorker.enable');
  const registrationId = await registered;
  for (const data of ['', 'another text']) {
    await session.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId,
      data,
    });
  }
  const shown = () => worker.evaluate(() => (globalThis as unknown as { shown: unknown[] }).shown);
  const text = ['دار الوقار', 'يوجد تحديث جديد من المركز.'];
  await expect.poll(shown).toEqual([text, text]);
});
