// A fake install store for component tests: a fixed kind, with the actions recorded.
import { vi } from 'vitest';
import type { InstallKind, InstallState, InstallStore } from '../platform/pwa/install.ts';

export function fakeInstall(kind: InstallKind = 'none', dismissed = false) {
  let state: InstallState = { kind, dismissed };
  const listeners = new Set<() => void>();
  const set = (next: Partial<InstallState>): void => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const store = {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    install: vi.fn(async () => undefined),
    dismiss: vi.fn(() => set({ dismissed: true })),
    /** Test only: changes the state as the browser would. */
    set,
  } satisfies InstallStore & { set: (next: Partial<InstallState>) => void };
  return store;
}
