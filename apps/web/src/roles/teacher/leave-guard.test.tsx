// The leave guard's reload after a failed download (T2.2). The ways out are tested on the real page, in
// teacher.test.tsx.
import { renderHook } from '@testing-library/react';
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
      useLeaveGuard(unsent, {
        onSignOut: async () => null,
        onSwitchRole: async () => null,
        onChunkFailure,
        holdUpdates: () => () => undefined,
      }),
    {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <RouterProvider history={history}>{children}</RouterProvider>
      ),
    },
  );
  unsent.set({ onBack: () => false });
  expect(result.current.onChunkFailure()).toBe(false);
  expect(onChunkFailure).not.toHaveBeenCalled();
  unsent.set(null);
  expect(result.current.onChunkFailure()).toBe(true);
});
