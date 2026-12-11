import { describe, expect, it, vi } from 'vitest';
import {
  createInstall,
  DISMISSED_KEY,
  type InstallHost,
  installKind,
  type PromptEvent,
} from './install.ts';

const UA = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  iphoneWhatsApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/24.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0',
  androidFacebook:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 [FBAN/EMA;FBLC/ar_AR;FBAV/400.0]',
  ipadOs:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  desktopFirefox:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0',
};

const env = (userAgent: string, maxTouchPoints = 0, standalone = false) => ({
  userAgent,
  maxTouchPoints,
  standalone,
});

describe('installKind (design §5.4, V7)', () => {
  it.each([
    ['Chrome on Android with its prompt', env(UA.androidChrome, 5), true, 'prompt'],
    ['Chrome on Android before its prompt', env(UA.androidChrome, 5), false, 'manual'],
    ['Firefox on Android', env(UA.androidFirefox, 5), false, 'manual'],
    ['Safari on iPhone', env(UA.iphoneSafari, 5), false, 'ios'],
    ['iPadOS, which reports a Mac', env(UA.ipadOs, 5), false, 'ios'],
    ['Safari on a Mac', env(UA.ipadOs, 0), false, 'none'],
    ['WhatsApp on iPhone', env(UA.iphoneWhatsApp, 5), false, 'in-app'],
    ['Instagram on iPhone', env(UA.iphoneInstagram, 5), false, 'in-app'],
    ['Facebook on Android, even with a prompt', env(UA.androidFacebook, 5), true, 'in-app'],
    ['an Android WebView', env(UA.androidWebView, 5), false, 'in-app'],
    ['desktop Firefox', env(UA.desktopFirefox), false, 'none'],
    ['the installed app', env(UA.iphoneSafari, 5, true), false, 'none'],
    ['the installed app, even with a prompt', env(UA.androidChrome, 5, true), true, 'none'],
  ] as const)('gives %s the %s guidance', (_, host, hasPrompt, expected) => {
    expect(installKind(host, hasPrompt)).toBe(expected);
  });
});

function setup({
  userAgent = UA.androidChrome,
  stored = null as string | null,
  readThrows = false,
  writeThrows = false,
} = {}) {
  let promptListener: ((event: PromptEvent) => void) | undefined;
  let installedListener: (() => void) | undefined;
  const written: [string, string][] = [];
  const host: InstallHost = {
    ...env(userAgent, 5),
    onPrompt: (listener) => {
      promptListener = listener;
    },
    onInstalled: (listener) => {
      installedListener = listener;
    },
    read: (key) => {
      if (readThrows) throw new Error('storage disabled');
      return key === DISMISSED_KEY ? stored : null;
    },
    write: (key, value) => {
      if (writeThrows) throw new Error('quota');
      written.push([key, value]);
    },
  };
  const store = createInstall(host);
  const offer = (outcome = 'accepted', prompt = vi.fn(async () => undefined)) => {
    const event = { preventDefault: vi.fn(), prompt, userChoice: Promise.resolve({ outcome }) };
    promptListener?.(event);
    return event;
  };
  return { store, offer, written, installed: () => installedListener?.() };
}

describe('createInstall', () => {
  it('starts from this browser’s guidance and the stored dismissal', () => {
    expect(setup().store.get()).toEqual({ kind: 'manual', dismissed: false });
    expect(setup({ stored: '1' }).store.get()).toEqual({ kind: 'manual', dismissed: true });
    expect(setup({ readThrows: true }).store.get().dismissed).toBe(false);
  });

  it('keeps the browser’s prompt for the card, and tells its listeners', () => {
    const { store, offer } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    const event = offer();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(store.get().kind).toBe('prompt');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('hides the card once the prompt installs the app', async () => {
    const { store, offer } = setup();
    const event = offer('accepted');
    await store.install();
    expect(event.prompt).toHaveBeenCalledOnce();
    expect(store.get().kind).toBe('none');
  });

  it('falls back to the manual steps when the prompt is declined or refused', async () => {
    const declined = setup();
    declined.offer('dismissed');
    await declined.store.install();
    expect(declined.store.get().kind).toBe('manual');
    const refused = setup();
    refused.offer(
      'accepted',
      vi.fn(async () => Promise.reject(new Error('already shown'))),
    );
    await refused.store.install();
    expect(refused.store.get().kind).toBe('manual');
  });

  it('does nothing when asked to install without a prompt', async () => {
    const { store } = setup();
    await store.install();
    expect(store.get().kind).toBe('manual');
  });

  it('hides the card when the browser reports the app installed', () => {
    const { store, installed } = setup({ userAgent: UA.iphoneSafari });
    expect(store.get().kind).toBe('ios');
    installed();
    expect(store.get().kind).toBe('none');
  });

  it('remembers a dismissal on the device, and still closes when storage fails', () => {
    const { store, written } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.dismiss();
    expect(written).toEqual([[DISMISSED_KEY, '1']]);
    expect(store.get().dismissed).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
    store.dismiss();
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    const failing = setup({ writeThrows: true });
    failing.store.dismiss();
    expect(failing.store.get().dismissed).toBe(true);
  });
});
