import { describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';
import { createSessionStore, requiredPath, type Session } from './session.ts';

const USER: CurrentUser = {
  personId: 'p'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'parent',
  roles: ['parent'],
  mustChangePassword: false,
};
const signedIn = (user: Partial<CurrentUser> = {}): Session => ({
  status: 'signedIn',
  user: { ...USER, ...user },
});

describe('createSessionStore', () => {
  it('starts loading and notifies subscribers of each change until they leave', () => {
    const store = createSessionStore();
    const listener = vi.fn();
    const leave = store.subscribe(listener);
    expect(store.get()).toEqual({ status: 'loading' });
    store.set(signedIn());
    expect(listener).toHaveBeenCalledOnce();
    leave();
    store.set({ status: 'signedOut', notice: undefined });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('shows the session-ended notice only when a session in use ends', () => {
    const fresh = createSessionStore();
    fresh.signal('unauthenticated');
    expect(fresh.get()).toEqual({ status: 'signedOut', notice: undefined });

    const used = createSessionStore(signedIn());
    used.signal('unauthenticated');
    expect(used.get()).toEqual({ status: 'signedOut', notice: strings.errors.sessionEnded });
  });

  it('turns a password_change_required answer into the forced change', () => {
    const store = createSessionStore(signedIn());
    store.signal('password_change_required');
    expect(store.get()).toEqual(signedIn({ mustChangePassword: true }));
    const listener = vi.fn();
    store.subscribe(listener);
    store.signal('password_change_required');
    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores password_change_required before anyone is signed in', () => {
    const store = createSessionStore();
    store.signal('password_change_required');
    expect(store.get()).toEqual({ status: 'loading' });
  });

  it('ignores every signal while a sign-out is in progress, and not after', () => {
    const store = createSessionStore(signedIn());
    store.setLeaving(true);
    store.signal('unauthenticated');
    store.signal('password_change_required');
    expect(store.get()).toEqual(signedIn());
    store.setLeaving(false);
    store.signal('unauthenticated');
    expect(store.get().status).toBe('signedOut');
  });
});

describe('requiredPath', () => {
  it('leaves the address alone while loading or after a failed start', () => {
    expect(requiredPath({ status: 'loading' }, '/x')).toBeNull();
    expect(
      requiredPath({ status: 'failed', requestId: undefined, offline: true, closed: false }, '/x'),
    ).toBeNull();
  });

  it('sends a signed-out user to the login screen', () => {
    const out: Session = { status: 'signedOut', notice: undefined };
    expect(requiredPath(out, '/results')).toBe('/login');
    expect(requiredPath(out, '/login')).toBeNull();
  });

  it('keeps an open second-factor step on the login address (T0.7b)', () => {
    const step: Session = { status: 'step', step: { stage: 'verify', factors: ['totp'] } };
    expect(requiredPath(step, '/results')).toBe('/login');
    expect(requiredPath(step, '/login')).toBeNull();
  });

  it('keeps a user who must change the password on that screen, with no skip', () => {
    const due = signedIn({ mustChangePassword: true });
    for (const path of ['/', '/login', '/results', '/inbox']) {
      expect(requiredPath(due, path)).toBe('/password');
    }
    expect(requiredPath(due, '/password')).toBeNull();
  });

  it('sends a signed-in user away from the login and password screens to the home', () => {
    expect(requiredPath(signedIn(), '/login')).toBe('/');
    expect(requiredPath(signedIn(), '/password')).toBe('/');
    expect(requiredPath(signedIn(), '/results')).toBeNull();
  });
});
