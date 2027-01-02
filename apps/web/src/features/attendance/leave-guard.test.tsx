// The leave guard's reload after a failed download, and a sign-out during a sending (T2.2). The ways out are tested on the real page, in
// the role's own tests.
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { createUnsentStore, useLeaveGuard } from './leave-guard.tsx';

it('reloads for a failed download only while nothing would be lost', () => {
  const unsent = createUnsentStore();
  const onChunkFailure = vi.fn(() => true);
  const history = createMemoryHistory('/');
  const { result } = renderHook(
    () =>
      useLeaveGuard(
        unsent,
        {
          onSignOut: async () => null,
          onSwitchRole: async () => null,
          onChunkFailure,
          holdUpdates: () => () => undefined,
        },
        history,
      ),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <RouterProvider history={history}>{children}</RouterProvider>
      ),
    },
  );
  unsent.set({ onBack: () => false, sending: false });
  expect(result.current.onChunkFailure()).toBe(false);
  expect(onChunkFailure).not.toHaveBeenCalled();
  unsent.set(null);
  expect(result.current.onChunkFailure()).toBe(true);
});

it.each([
  ['sent', null, 1],
  ['refused', { onBack: () => false, sending: false }, 0],
] as const)('signs out only after the answer: %s', async (_answer, after, signedOut) => {
  const unsent = createUnsentStore();
  const onSignOut = vi.fn(async () => null);
  const history = createMemoryHistory('/');
  const { result } = renderHook(
    () =>
      useLeaveGuard(
        unsent,
        {
          onSignOut,
          onSwitchRole: async () => null,
          onChunkFailure: () => true,
          holdUpdates: () => () => undefined,
        },
        history,
      ),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <RouterProvider history={history}>{children}</RouterProvider>
      ),
    },
  );
  act(() => unsent.set({ onBack: () => false, sending: true }));
  const leaving = result.current.onSignOut();
  await Promise.resolve();
  expect(onSignOut).not.toHaveBeenCalled();
  await act(async () => {
    unsent.set(after);
    await leaving;
  });
  expect(onSignOut).toHaveBeenCalledTimes(signedOut);
  await waitFor(() => expect(result.current.sheet === null).toBe(after === null));
});
