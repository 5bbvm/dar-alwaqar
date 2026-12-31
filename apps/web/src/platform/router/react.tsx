// React bindings for the in-house router (D-101): the current path, navigation and links.
import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from 'react';
import type { RouterHistory } from './router.ts';

const RouterContext = createContext<RouterHistory | null>(null);

export function RouterProvider({
  history,
  children,
}: {
  readonly history: RouterHistory;
  readonly children: ReactNode;
}) {
  return <RouterContext value={history}>{children}</RouterContext>;
}

export function useRouter(): RouterHistory {
  const history = useContext(RouterContext);
  if (history === null) throw new Error('useRouter outside RouterProvider');
  return history;
}

export function usePath(): string {
  const history = useRouter();
  return useSyncExternalStore(history.subscribe, history.path);
}

/** A plain left click without modifiers is handled in the app; anything else is the browser's. */
export const isPlainClick = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function Link({
  to,
  onClick,
  ...props
}: { readonly to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const history = useRouter();
  return (
    <a
      {...props}
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || !isPlainClick(event)) return;
        event.preventDefault();
        history.push(to);
      }}
    />
  );
}
