// Sheet (T0.7 design §6): a bottom sheet on phones and a side dialog on a laptop, on Base UI's
// Dialog (D-022). It traps focus and closes on Esc, on a backdrop tap and on its close button. It is
// loaded with the sheets that use it, on first open (D-101 item 1), never on the first load.
import { Dialog } from '@base-ui/react/dialog';
import { type ReactNode, useRef } from 'react';
import { strings } from '../platform/i18n/strings.ts';
import { Icon } from './icon.tsx';
import { X } from './icons.ts';

export function Sheet({
  title,
  onClose,
  busy = false,
  dismissible = true,
  children,
}: {
  readonly title: string;
  /** The sheet is open while mounted; closing asks the owner to unmount it. */
  readonly onClose: () => void;
  /** While the sheet's action runs, it stays open, so the action's outcome is seen. */
  readonly busy?: boolean;
  /**
   * False: Esc, a backdrop tap and the close button do nothing, and the close button is not shown;
   * only the sheet's own action closes it (T0.7b: a code shown once, design 4.7).
   */
  readonly dismissible?: boolean;
  readonly children: ReactNode;
}) {
  // Without a close button the first tabbable control is the sheet's only way out; arriving there, one
  // stray Enter would close it. The title takes focus instead (design §6, P3 review).
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy && dismissible) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-ink/40" />
        <Dialog.Popup
          initialFocus={dismissible ? undefined : titleRef}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col gap-4 overflow-y-auto rounded-t-card bg-surface-raised px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-card outline-none lg:inset-x-auto lg:inset-y-0 lg:end-0 lg:max-h-none lg:w-96 lg:rounded-none"
        >
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title
              ref={titleRef}
              tabIndex={dismissible ? undefined : -1}
              className="text-lg font-semibold outline-none"
            >
              {title}
            </Dialog.Title>
            {dismissible ? (
              <Dialog.Close
                aria-label={strings.shell.close}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-card text-ink-muted"
              >
                <Icon icon={X} />
              </Dialog.Close>
            ) : null}
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
