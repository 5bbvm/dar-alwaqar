// What the worker does with a push (T3.2, D-144). A push has no content, and whatever one carries is ignored: the
// text is fixed. It is always shown, at once and without asking the server, because Safari takes the permission away
// from an app that shows nothing.
import { INBOX_PATH } from '../platform/pwa/constants.ts';
import { pushStrings } from './strings.ts';

/** A second one takes the place of the first, and is heard again. TypeScript does not know `renotify` yet. */
const OPTIONS: NotificationOptions & { readonly renotify: boolean } = {
  body: pushStrings.body,
  lang: 'ar',
  dir: 'rtl',
  tag: 'dar-update',
  renotify: true,
  icon: '/icons/icon-192.png',
};

export const showPush = (
  registration: Pick<ServiceWorkerRegistration, 'showNotification'>,
): Promise<void> => registration.showNotification(pushStrings.title, OPTIONS);

/** An open app comes to the front as it is, with whatever is typed in it, and reads its inbox again by itself. */
export async function openFromPush(
  notification: Pick<Notification, 'close'>,
  clients: {
    readonly matchAll: (options: {
      type: 'window';
    }) => Promise<readonly Pick<WindowClient, 'focus'>[]>;
    readonly openWindow: (url: string) => Promise<unknown>;
  },
): Promise<void> {
  notification.close();
  const [open] = await clients.matchAll({ type: 'window' });
  await (open === undefined ? clients.openWindow(INBOX_PATH) : open.focus());
}
