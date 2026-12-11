// The install card (T0.7 design §5.4, V7, V10; the approved mockup): the browser's prompt where it
// has one, otherwise the steps for this browser. Closing it is remembered on the device, and it never
// shows inside the installed app. On the login screen it is collapsed, for iOS and for an app's
// built-in browser, so people install (or move to their browser) before signing in, and sign in once
// (V7, D-101 item 8).
import { useId, useSyncExternalStore } from 'react';
import { strings } from '../../platform/i18n/strings.ts';
import type { InstallKind, InstallStore } from '../../platform/pwa/install.ts';
import { Button } from '../../ui/button.tsx';
import { Icon } from '../../ui/icon.tsx';
import { ChevronDown, X } from '../../ui/icons.ts';

const copy = strings.install;

function Guidance({ kind }: { readonly kind: InstallKind }) {
  if (kind === 'in-app') return <p>{copy.inApp}</p>;
  const steps = kind === 'ios' ? copy.iosSteps : kind === 'manual' ? copy.manualSteps : [];
  return (
    <>
      {steps.length > 0 ? (
        <ol aria-label={copy.steps} className="list-decimal ps-5">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {kind === 'ios' ? (
        <p className="mt-2 font-semibold">
          {copy.iosRelogin} {copy.iosCredentials}
        </p>
      ) : null}
    </>
  );
}

export interface InstallCardProps {
  readonly install: InstallStore;
  /** The login screen's form: collapsed, and only where installing changes how one signs in. */
  readonly collapsed?: boolean;
}

export function InstallCard({ install, collapsed = false }: InstallCardProps) {
  const { kind, dismissed } = useSyncExternalStore(install.subscribe, install.get);
  const titleId = useId();
  if (kind === 'none' || dismissed) return null;
  if (collapsed && kind !== 'ios' && kind !== 'in-app') return null;

  const close = (
    <button
      type="button"
      onClick={install.dismiss}
      aria-label={copy.close}
      className="-me-2 -mt-2 grid size-11 flex-none place-items-center rounded-card text-primary-ink/80 hover:text-primary-ink"
    >
      <Icon icon={X} />
    </button>
  );

  if (collapsed) {
    return (
      <section
        aria-labelledby={titleId}
        className="mb-6 rounded-card bg-ink p-3 text-sm text-primary-ink"
      >
        <details className="group">
          <summary
            id={titleId}
            className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden"
          >
            {copy.title}
            <span className="flex transition-transform duration-(--duration-state) group-open:rotate-180">
              <Icon icon={ChevronDown} />
            </span>
          </summary>
          <div className="mt-2 flex flex-col gap-1">
            <Guidance kind={kind} />
          </div>
        </details>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex gap-3 rounded-card bg-ink p-3 text-sm text-primary-ink"
    >
      <div className="flex flex-1 flex-col gap-1">
        <h2 id={titleId} className="text-base font-semibold">
          {copy.title}
        </h2>
        <p>{copy.lead}</p>
        {kind === 'prompt' ? (
          <div className="mt-2">
            <Button variant="secondary" onClick={() => void install.install()}>
              {copy.install}
            </Button>
          </div>
        ) : (
          <Guidance kind={kind} />
        )}
      </div>
      {close}
    </section>
  );
}
