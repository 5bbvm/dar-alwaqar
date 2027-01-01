// How the teacher's screens read data (D-134): one request when a screen asks for it, held only by that screen.
// No library: the teacher's first load is kept small (D-118 keeps TanStack Query to the admin's).
import { useCallback, useEffect, useState } from 'react';
import { failureMessage, type Loaded } from '../../features/shell/failure.tsx';
import type { ApiResult } from '../../platform/api/client.ts';

/**
 * `read` must keep its identity while it asks for the same thing. A newer request makes an older answer void.
 * What was read stays on screen while it reloads; `show` puts an answer there that came with a change.
 */
export function useRead<T>(read: () => Promise<ApiResult<T>>): {
  readonly state: Loaded<T>;
  /** Null when it failed, or when a newer read took its place. */
  readonly reload: () => Promise<T | null>;
  readonly show: (data: T) => void;
} {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [latest] = useState({ current: 0 });
  const reload = useCallback(async (): Promise<T | null> => {
    latest.current += 1;
    const mine = latest.current;
    setState((before) => (before.status === 'ready' ? before : { status: 'loading' }));
    const result = await read();
    if (mine !== latest.current) return null;
    setState(
      result.ok
        ? { status: 'ready', data: result.data }
        : { status: 'failed', message: failureMessage(result.failure) },
    );
    return result.ok ? result.data : null;
  }, [read, latest]);
  const show = useCallback(
    (data: T) => {
      latest.current += 1;
      setState({ status: 'ready', data });
    },
    [latest],
  );
  useEffect(() => {
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload, latest]);
  return { state, reload, show };
}

const TICK_MS = 15_000;

/** The device's time, renewed while the screen is open and when the app comes back to the front. */
export function useClock(): number {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const tick = () => setTime(Date.now());
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return time;
}
