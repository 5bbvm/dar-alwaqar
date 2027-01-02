// Turning the notifications on (T3.2, screens 13 and 14), on the parent's home. Nothing shows where they are on, or
// where the browser has none: an iPhone gets them only after the app is on its home screen.
import { useRef, useState } from 'react';
import { failureMessage, MessageAlert } from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import type { Push } from '../../platform/pwa/push.ts';
import { Button } from '../../ui/button.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Bell, X } from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { CARD } from './family-page.tsx';
import { pushCardStrings as text } from './strings.ts';

/** When it was closed on this phone. Nothing personal. */
export const PUSH_DISMISSED_KEY = 'dar.pushDismissed';
/** Then it is offered again: there is no other way to turn the notifications on. */
export const OFFERED_AGAIN_MS = 30 * 24 * 60 * 60_000;

const dismissedLately = (): boolean => {
  try {
    return Date.now() - Number(localStorage.getItem(PUSH_DISMISSED_KEY)) < OFFERED_AGAIN_MS;
  } catch {
    return false;
  }
};

export function PushCard({ push }: { readonly push: Push }) {
  const [permission, setPermission] = useState(push.permission);
  const [open, setOpen] = useState(() => permission === 'default' && !dismissedLately());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const card = useRef<HTMLElement>(null);

  /** The card goes, and the focus with it to the page's heading, not nowhere. */
  const close = (): void => {
    if (card.current?.contains(document.activeElement)) {
      document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
    setOpen(false);
  };
  const dismiss = (): void => {
    try {
      localStorage.setItem(PUSH_DISMISSED_KEY, String(Date.now()));
    } catch {
      // Without storage it is closed for this visit.
    }
    close();
  };
  const enable = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      // First, while the tap still counts: the iPhone asks only then.
      const answer = await push.ask();
      setPermission(answer);
      if (answer === 'denied') close();
      if (answer === 'granted') {
        const result = await push.connect();
        if (result.kind === 'failed') setError(failureMessage(result.failure));
        else {
          setUnsupported(result.kind === 'unsupported');
          close();
        }
      }
    } catch {
      setError({ text: strings.errors.unexpected });
    }
    setBusy(false);
  };

  if (permission === 'denied') return <Note>{text.denied}</Note>;
  if (unsupported) return <Note>{text.unsupported}</Note>;
  if (!open) return null;
  return (
    <section ref={card} aria-labelledby="push" className={`mt-4 ${CARD}`}>
      <div className="flex items-center gap-2 font-semibold">
        <Icon icon={Bell} />
        <h2 id="push" className="flex-1">
          {text.title}
        </h2>
        <button
          type="button"
          onClick={dismiss}
          aria-label={strings.install.close}
          className="-me-2 -my-2 grid size-11 flex-none place-items-center rounded-card"
        >
          <Icon icon={X} />
        </button>
      </div>
      <p className="text-sm">{text.when}</p>
      <p className="text-sm text-ink-muted">{text.lockScreen}</p>
      {error === null ? null : <MessageAlert message={error} />}
      <Button block busy={busy} busyLabel={text.enable} onClick={() => void enable()}>
        {text.enable}
      </Button>
    </section>
  );
}

const Note = ({ children }: { readonly children: string }) => (
  <div className="mt-4">
    <InlineAlert tone="info">{children}</InlineAlert>
  </div>
);
