import { expect, it, vi } from 'vitest';
import { openFromPush, showPush } from './push.ts';

it('shows the one fixed text, in place of the last one and heard again', async () => {
  const showNotification = vi.fn(async () => undefined);
  await showPush({ showNotification });
  expect(showNotification).toHaveBeenCalledExactlyOnceWith('دار الوقار', {
    body: 'يوجد تحديث جديد من المركز.',
    lang: 'ar',
    dir: 'rtl',
    tag: 'dar-update',
    renotify: true,
    icon: '/icons/icon-192.png',
  });
});

it('brings an open app to the front without leaving its page', async () => {
  const [close, focus, openWindow] = [vi.fn(), vi.fn(), vi.fn()];
  const matchAll = vi.fn(async () => [{ focus }]);
  await openFromPush({ close }, { matchAll, openWindow });
  expect(matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
  expect(close).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
  expect(openWindow).not.toHaveBeenCalled();
});

it('opens the inbox when the app is closed', async () => {
  const openWindow = vi.fn();
  await openFromPush({ close: vi.fn() }, { matchAll: async () => [], openWindow });
  expect(openWindow).toHaveBeenCalledExactlyOnceWith('/inbox');
});
