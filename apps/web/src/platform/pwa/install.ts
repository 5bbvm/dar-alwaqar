// Install guidance (T0.7 design §5.4, V7, V10; plan P3.4): which guidance this browser gets, the
// browser's own install prompt when it offers one, and the device's "not now". Pure apart from the
// injected host, so every path is tested. The only thing stored is the dismissal flag: no
// personal data.

/** What the install card offers on this browser. */
export type InstallKind =
  /** The browser's own install prompt (Chrome and Edge on Android and desktop). */
  | 'prompt'
  /** iOS: the three Share steps, and the warning that the installed app signs in again (D-035). */
  | 'ios'
  /** Android without a prompt: the browser menu steps. */
  | 'manual'
  /** An app's built-in browser (WhatsApp and similar): open the link in Safari or Chrome. */
  | 'in-app'
  /** Already installed, or a browser that cannot install: no card. */
  | 'none';

export interface InstallState {
  readonly kind: InstallKind;
  /** The card was closed on this device. */
  readonly dismissed: boolean;
}

/** The parts of the browser's `beforeinstallprompt` event that are used. */
export interface PromptEvent {
  readonly preventDefault: () => void;
  readonly prompt: () => Promise<unknown>;
  readonly userChoice: Promise<{ readonly outcome: string }>;
}

export interface InstallHost {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** Running as the installed app (display-mode standalone, or iOS's navigator.standalone). */
  readonly standalone: boolean;
  readonly onPrompt: (listener: (event: PromptEvent) => void) => void;
  readonly onInstalled: (listener: () => void) => void;
  readonly read: (key: string) => string | null;
  readonly write: (key: string, value: string) => void;
}

export interface InstallStore {
  readonly get: () => InstallState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Shows the browser's prompt; the card goes away if the app is installed. */
  readonly install: () => Promise<void>;
  readonly dismiss: () => void;
}

export const DISMISSED_KEY = 'dar.installDismissed';

/** The built-in browsers of common apps, and Android WebViews, which cannot install the app. */
const IN_APP =
  /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|Telegram|; wv\)/i;
const IOS = /iPhone|iPad|iPod/;
const ANDROID = /Android/;

/** iPadOS reports a Mac user agent; only touch tells them apart. */
function isIos(userAgent: string, maxTouchPoints: number): boolean {
  return IOS.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function installKind(
  host: Pick<InstallHost, 'userAgent' | 'maxTouchPoints' | 'standalone'>,
  hasPrompt: boolean,
): InstallKind {
  if (host.standalone) return 'none';
  if (IN_APP.test(host.userAgent)) return 'in-app';
  if (hasPrompt) return 'prompt';
  if (isIos(host.userAgent, host.maxTouchPoints)) return 'ios';
  if (ANDROID.test(host.userAgent)) return 'manual';
  return 'none';
}

export function createInstall(host: InstallHost): InstallStore {
  const listeners = new Set<() => void>();
  let prompt: PromptEvent | undefined;
  let installed = false;
  const compute = (dismissed: boolean): InstallState => ({
    kind: installed ? 'none' : installKind(host, prompt !== undefined),
    dismissed,
  });
  let state = compute(readDismissed(host));
  const update = (dismissed = state.dismissed): void => {
    const next = compute(dismissed);
    if (next.kind === state.kind && next.dismissed === state.dismissed) return;
    state = next;
    for (const listener of listeners) listener();
  };

  host.onPrompt((event) => {
    // Keeps the browser's own mini-bar away: the card offers the prompt at a moment the user chose.
    event.preventDefault();
    prompt = event;
    update();
  });
  host.onInstalled(() => {
    installed = true;
    update();
  });

  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    install: async () => {
      const event = prompt;
      if (event === undefined) return;
      // A prompt can be shown once; a declined one falls back to the manual guidance.
      prompt = undefined;
      try {
        await event.prompt();
        const { outcome } = await event.userChoice;
        if (outcome === 'accepted') installed = true;
      } catch {
        // The browser refused to show it (for example, already shown): the guidance remains.
      }
      update();
    },
    dismiss: () => {
      try {
        host.write(DISMISSED_KEY, '1');
      } catch {
        // Storage can be unavailable; the card still closes for this visit.
      }
      update(true);
    },
  };
}

function readDismissed(host: InstallHost): boolean {
  try {
    return host.read(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}
