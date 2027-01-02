// A push in the real browser (T3.2, D-144): the worker shows the one fixed text, whatever arrives. Signed out, so that
// no address is asked from a push service.
import { expect, test } from '@playwright/test';
import { E2E_ORIGIN } from '../scripts/lib/e2e-run.ts';
import { pushStrings } from '../src/sw/strings.ts';

test('a push shows the fixed text and nothing that it carries', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: E2E_ORIGIN });
  await page.goto('/login');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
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
      origin: E2E_ORIGIN,
      registrationId,
      data,
    });
  }
  const shown = () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return (await registration.getNotifications()).map(({ title, body, tag }) => [
        title,
        body,
        tag,
      ]);
    });
  // The second took the place of the first.
  await expect.poll(shown).toEqual([[pushStrings.title, pushStrings.body, 'dar-update']]);
});
