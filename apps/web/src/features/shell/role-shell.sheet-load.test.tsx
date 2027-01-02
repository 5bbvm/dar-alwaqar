import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import StudentLayout from '../../roles/student/layout.tsx';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { fakePush } from '../../testing/push.ts';

// The sheets chunk fails to load as many times as `failures` says, then loads. A failed import is
// not cached, so each open asks again. The steps share one test: once loaded, the module stays.
const state = vi.hoisted(() => ({ failures: 0 }));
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
  activeRole: 'student',
  roles: ['student'],
  mustChangePassword: false,
};

function show(onChunkFailure: () => boolean) {
  render(
    <RouterProvider history={createMemoryHistory('/')}>
      <StudentLayout
        user={USER}
        api={fakeApi()}
        onSignOut={() => new Promise(() => undefined)}
        onSwitchRole={() => new Promise(() => undefined)}
        onLoaded={() => undefined}
        onChunkFailure={onChunkFailure}
        holdUpdates={() => () => undefined}
        install={fakeInstall()}
        push={fakePush()}
      />
    </RouterProvider>,
  );
}
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

describe('a sheet that fails to load', () => {
  it('reloads once online, and otherwise offers a retry and a way out', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.failures = 3;

    // Online after a deploy: the app reloads to fetch the current version; nothing else shows.
    const reloads = vi.fn(() => true);
    show(reloads);
    await press(strings.shell.account);
    await vi.waitFor(() => expect(reloads).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    // Offline, or already reloaded: a message with the retry focused, and «إلغاء» removes it.
    const stays = vi.fn(() => false);
    show(stays);
    await press(strings.shell.account);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(strings.errorScreen.title);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: strings.errors.retry }));
    await press(strings.shell.cancel);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: strings.errors.retry })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: strings.shell.account }),
    );

    // Opening again tries again; it fails once more, and the retry then loads the sheet.
    await press(strings.shell.account);
    await screen.findByRole('alert');
    await press(strings.errors.retry);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(stays).toHaveBeenCalledTimes(2);
  });
});
