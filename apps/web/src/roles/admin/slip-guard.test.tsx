// The slip guard's reload after a failed download (T1.3a, D-125). The ways out are tested on the real pages,
// in people/add.test.tsx.
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { ADD_PATH, useSlipGuard } from './slip-guard.tsx';
import { createSlipStore } from './slips.ts';

function setup() {
  const slips = createSlipStore();
  const onChunkFailure = vi.fn(() => true);
  const onSignOut = vi.fn(async () => null);
  const history = createMemoryHistory(ADD_PATH);
  const { result } = renderHook(
    () =>
      useSlipGuard(slips, {
        onSignOut,
        onSwitchRole: async () => null,
        onChunkFailure,
        holdUpdates: () => () => undefined,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <RouterProvider history={history}>{children}</RouterProvider>
      ),
    },
  );
  return { slips, onChunkFailure, onSignOut, history, result };
}

it('lets a failed download reload the page only when no slip can be lost', async () => {
  const { slips, onChunkFailure, result } = setup();
  const personId = '1'.repeat(32);
  await act(() =>
    slips.receive(async () => ({
      ok: true,
      data: {
        personId,
        fullName: 'ولي أمر 1',
        loginCode: '48217360',
        temporaryPassword: 'aaaa-bbbb-cccc',
        expiresAt: 0,
      },
    })),
  );
  expect(result.current.onChunkFailure()).toBe(false);
  expect(onChunkFailure).not.toHaveBeenCalled();
  act(() => slips.markPrinted([personId]));
  expect(result.current.onChunkFailure()).toBe(true);
});

it('asks nothing while a setup code is on screen, nor after it was read', async () => {
  const { slips, onSignOut, history, result } = setup();
  const owner = { personId: '1'.repeat(32), fullName: 'عضو إدارة 1' };
  const code = { enrolmentCode: 'ABCDE', expiresAt: 0 };
  await act(() => slips.reveal(owner, async () => ({ ok: true, data: code })));
  expect(result.current.sheet).not.toBeNull();
  // Back, a link and a sign-out: each waits, and none is remembered for later.
  act(() => {
    window.history.replaceState(null, '', window.location.pathname);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  act(() => slips.forgetCode());
  expect(result.current.sheet).toBeNull();
  await act(() => slips.reveal(owner, async () => ({ ok: true, data: code })));
  act(() => result.current.history.push('/settings'));
  await act(async () => {
    await result.current.onSignOut();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  act(() => slips.forgetCode());
  expect(result.current.sheet).toBeNull();
  expect(onSignOut).not.toHaveBeenCalled();
  expect(history.path()).toBe(ADD_PATH);
});
