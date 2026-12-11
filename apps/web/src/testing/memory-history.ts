// A router history held in memory, for tests that must not depend on window.location.
import type { RouterHistory } from '../platform/router/router.ts';

export interface MemoryHistory extends RouterHistory {
  /** Every path the app moved to, in order, with how it moved. */
  readonly moves: { readonly method: 'push' | 'replace'; readonly path: string }[];
}

export function createMemoryHistory(initial = '/'): MemoryHistory {
  let current = initial;
  const listeners = new Set<() => void>();
  const moves: MemoryHistory['moves'] = [];
  const move = (method: 'push' | 'replace') => (path: string) => {
    moves.push({ method, path });
    if (path === current) return;
    current = path;
    for (const listener of listeners) listener();
  };
  return {
    moves,
    path: () => current,
    push: move('push'),
    replace: move('replace'),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
