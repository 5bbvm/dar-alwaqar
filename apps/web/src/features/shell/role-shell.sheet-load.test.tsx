import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import ParentLayout from '../../roles/parent/layout.tsx';
import { createMemoryHistory } from '../../testing/memory-history.ts';

// The sheets chunk fails to load once (offline), then loads.
const state = vi.hoisted(() => ({ failures: 1 }));
vi.mock('./sheets.tsx', async (importOriginal) => {
  if (state.failures > 0) {
    state.failures -= 1;
    throw new TypeError('Failed to fetch dynamically imported module');
  }
  return importOriginal();
});

const USER: CurrentUser = {
  personId: 'p'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'parent',
  roles: ['parent'],
  mustChangePassword: false,
};

describe('a sheet that fails to load', () => {
  it('shows a message with a retry instead of reloading the page, and the retry loads it', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <RouterProvider history={createMemoryHistory('/')}>
        <ParentLayout
          user={USER}
          onSignOut={() => new Promise(() => undefined)}
          onSwitchRole={() => new Promise(() => undefined)}
          onLoaded={() => undefined}
        />
      </RouterProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: strings.shell.account }));
    });
    expect((await screen.findByRole('alert')).textContent).toBe(strings.errors.offline);
    expect(reload).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: strings.errors.retry }));
    });
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
