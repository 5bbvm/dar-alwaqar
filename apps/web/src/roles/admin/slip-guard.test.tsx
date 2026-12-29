// The slip guard's reload after a failed download (T1.3a, D-125). The ways out are tested on the real pages,
// in people/add.test.tsx.
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { ADD_PATH, useSlipGuard } from './slip-guard.tsx';
import { createSlipStore } from './slips.ts';

it('lets a failed download reload the page only when no slip can be lost', async () => {
  const slips = createSlipStore();
  const onChunkFailure = vi.fn(() => true);
  const history = createMemoryHistory(ADD_PATH);
  const { result } = renderHook(
    () =>
      useSlipGuard(slips, {
        onSignOut: async () => null,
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
