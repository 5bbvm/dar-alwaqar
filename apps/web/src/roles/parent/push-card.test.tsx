// Turning the notifications on (T3.2, screens 13 and 14): when the card shows, and what each answer does.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { strings } from '../../platform/i18n/strings.ts';
import type { Push } from '../../platform/pwa/push.ts';
import { fakePush } from '../../testing/push.ts';
import { OFFERED_AGAIN_MS, PUSH_DISMISSED_KEY, PushCard } from './push-card.tsx';
import { pushCardStrings as text } from './strings.ts';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (over: Parameters<typeof fakePush>[0] = {}) => {
  const push = fakePush({ permission: vi.fn(() => 'default'), ...over });
  const { container } = render(
    <main>
      <h1 tabIndex={-1}>الرئيسية</h1>
      <PushCard push={push} />
    </main>,
  );
  return { push, container };
};
const title = () => screen.queryByRole('heading', { name: text.title });
const press = async (name: string = text.enable) => {
  const button = screen.getByRole('button', { name });
  button.focus();
  await act(async () => void fireEvent.click(button));
};
const onHeading = () => document.activeElement?.tagName === 'H1';

it('offers it, turns it on, and goes', async () => {
  const { push } = show();
  expect(title()).not.toBeNull();
  expect(screen.getByText(text.when)).toBeDefined();
  expect(screen.getByText(text.lockScreen)).toBeDefined();
  await press();
  expect(push.connect).toHaveBeenCalledOnce();
  expect(title()).toBeNull();
  expect(onHeading()).toBe(true);
});

it.each(['granted', undefined] as const)(
  'shows nothing when the permission is %s',
  (permission) => {
    show({ permission: vi.fn(() => permission) });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  },
);

it('says how to allow it again after a refusal, now and at the next visit', async () => {
  const { push } = show({ ask: vi.fn(async () => 'denied') });
  await press();
  expect(screen.getByRole('status').textContent).toBe(text.denied);
  expect(title()).toBeNull();
  expect(push.connect).not.toHaveBeenCalled();
  expect(onHeading()).toBe(true);
  cleanup();
  show({ permission: vi.fn(() => 'denied') });
  expect(screen.getByRole('status').textContent).toBe(text.denied);
});

it('stays when the question was closed without an answer', async () => {
  const { push } = show({ ask: vi.fn(async () => 'default') });
  await press();
  expect(title()).not.toBeNull();
  expect(push.connect).not.toHaveBeenCalled();
});

it('says what failed and can be tried again', async () => {
  let fail: (reason: Error) => void = () => undefined;
  const connect = vi
    .fn<Push['connect']>()
    .mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'network' } })
    .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    .mockResolvedValue({ kind: 'on' });
  show({ connect });
  await press();
  expect(screen.getByRole('alert').textContent).toBe(strings.errors.offline);
  await press();
  // The old message is gone while it is tried again.
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => fail(new Error('no worker')));
  expect(screen.getByRole('alert').textContent).toBe(strings.errors.unexpected);
  await press();
  expect(title()).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says that this browser cannot', async () => {
  show({ connect: vi.fn(async () => ({ kind: 'unsupported' })) });
  await press();
  expect(screen.getByRole('status').textContent).toBe(text.unsupported);
  expect(title()).toBeNull();
});

it('is closed for 30 days on this phone, also without storage for this visit', async () => {
  show();
  await press(strings.install.close);
  expect(title()).toBeNull();
  expect(onHeading()).toBe(true);
  cleanup();
  show();
  expect(title()).toBeNull();
  for (const [ago, offered] of [
    [OFFERED_AGAIN_MS - 60_000, false],
    [OFFERED_AGAIN_MS, true],
  ] as const) {
    cleanup();
    localStorage.setItem(PUSH_DISMISSED_KEY, String(Date.now() - ago));
    show();
    expect(title() !== null).toBe(offered);
  }
  cleanup();
  vi.stubGlobal('localStorage', undefined);
  show();
  await press(strings.install.close);
  expect(title()).toBeNull();
});
