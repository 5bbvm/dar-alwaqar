import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, ApiResult, CurrentUser, LoginResult } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { fakeInstall } from '../../testing/install.ts';
import { LoginScreen } from './login-screen.tsx';

const USER: CurrentUser = {
  personId: 'a'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'parent',
  roles: ['parent'],
  mustChangePassword: false,
};
const SIGNED_IN: LoginResult = { kind: 'user', user: USER };
const problem = (
  status: number,
  code: string | undefined,
  extra: Partial<Extract<ApiFailure, { kind: 'problem' }>> = {},
): ApiResult<LoginResult> => ({
  ok: false,
  failure: {
    kind: 'problem',
    status,
    code: code as never,
    requestId: 'r'.repeat(32),
    retryAfterSeconds: undefined,
    issues: [],
    ...extra,
  },
});

function setup(...answers: ApiResult<LoginResult>[]) {
  const login = vi.fn(async () => answers.shift() ?? { ok: true as const, data: SIGNED_IN });
  const onSignedIn = vi.fn();
  const onStep = vi.fn();
  const wait = vi.fn(async () => {});
  render(<LoginScreen api={{ login }} onSignedIn={onSignedIn} onStep={onStep} wait={wait} />);
  const code = screen.getByLabelText(strings.login.code) as HTMLInputElement;
  const password = screen.getByLabelText(strings.login.password) as HTMLInputElement;
  const button = screen.getByRole('button', { name: strings.login.submit });
  const fill = (codeValue: string, passwordValue = 'correct horse') => {
    fireEvent.change(code, { target: { value: codeValue } });
    fireEvent.change(password, { target: { value: passwordValue } });
  };
  const submit = async () => {
    await act(async () => {
      fireEvent.click(button);
    });
  };
  return { login, onSignedIn, onStep, wait, code, password, button, fill, submit };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('LoginScreen', () => {
  it('focuses the page heading and keeps the button inactive until both fields hold something', () => {
    const { button, fill } = setup();
    expect(document.activeElement?.textContent).toBe(strings.login.title);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fill('12345678');
    expect(button.getAttribute('aria-disabled')).toBeNull();
  });

  it('normalises a pasted code and signs in', async () => {
    const { login, onSignedIn, code, fill, submit } = setup();
    fill('١٢٣٤ 5678');
    await submit();
    expect(code.value).toBe('12345678');
    expect(login).toHaveBeenCalledWith('12345678', 'correct horse');
    expect(onSignedIn).toHaveBeenCalledWith(USER);
  });

  it('normalises the code while typing, before any submit (design V2)', () => {
    const { code } = setup();
    fireEvent.change(code, { target: { value: '\u0661\u0662 34' } });
    expect(code.value).toBe('1234');
  });

  it('moves focus to the code after a 422 fallback', async () => {
    const { code, fill, submit } = setup(problem(422, 'validation_failed'));
    fill('12345678');
    await submit();
    expect(document.activeElement).toBe(code);
  });

  it('checks the code length before sending anything', async () => {
    const { login, code, fill, submit } = setup();
    fill('1234567');
    await submit();
    expect(login).not.toHaveBeenCalled();
    expect(screen.getByText(strings.login.codeLength)).toBeTruthy();
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(code);
  });

  it('says only that the code or password is wrong, and clears the password', async () => {
    const { password, code, fill, submit } = setup(problem(401, 'invalid_credentials'));
    fill('12345678');
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(strings.errors.invalidCredentials);
    expect(password.value).toBe('');
    expect(code.value).toBe('12345678');
  });

  it('counts down a throttle from Retry-After and announces the end once', async () => {
    vi.useFakeTimers();
    const { button, fill, submit } = setup(
      problem(429, 'too_many_attempts', { retryAfterSeconds: 3 }),
    );
    fill('12345678');
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(strings.login.throttled);
    expect(screen.getByText('0:03')).toBeTruthy();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(strings.login.throttleOver);
  });

  it('retries a busy answer once, silently, then says the service is busy', async () => {
    const { login, wait, fill, submit } = setup(
      problem(503, 'service_busy', { retryAfterSeconds: 30 }),
      problem(503, 'service_busy'),
    );
    fill('12345678');
    await submit();
    expect(login).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(10);
    expect(screen.getByRole('alert').textContent).toBe(strings.errors.busy);
  });

  it('signs in when the silent retry succeeds', async () => {
    const { onSignedIn, wait, fill, submit } = setup(problem(503, 'service_busy'));
    fill('12345678');
    await submit();
    expect(wait).toHaveBeenCalledWith(1);
    expect(onSignedIn).toHaveBeenCalledWith(USER);
  });

  it('keeps the typed values when offline', async () => {
    const { code, password, fill, submit } = setup({ ok: false, failure: { kind: 'network' } });
    fill('12345678');
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(strings.errors.offline);
    expect(code.value).toBe('12345678');
    expect(password.value).toBe('correct horse');
  });

  it('shows the request ID under an unexpected error, even for an unknown code', async () => {
    const { fill, submit } = setup(problem(500, undefined));
    fill('12345678');
    await submit();
    expect(screen.getByRole('alert').textContent).toContain(strings.errors.unexpected);
    expect(screen.getByRole('alert').textContent).toContain('r'.repeat(32));
  });

  it.each([
    ['validation_failed', strings.login.codeLength],
    ['admin_login_unavailable', strings.errors.adminUnavailable],
    ['mfa_grant_required', strings.errors.mfaGrantRequired],
    ['temporary_password_expired', strings.errors.temporaryPasswordExpired],
  ])('maps %s to its designed message', async (code, text) => {
    const { fill, submit } = setup(problem(code === 'validation_failed' ? 422 : 403, code));
    fill('12345678');
    await submit();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('hands an opened second-factor step to the app, never as a user (T0.7b)', async () => {
    const step = { stage: 'verify' as const, factors: ['passkey' as const, 'totp' as const] };
    const { fill, submit, onStep, onSignedIn } = setup({
      ok: true,
      data: { kind: 'step', step },
    });
    fill('12345678');
    await submit();
    expect(onStep).toHaveBeenCalledWith(step);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('shows a notice passed by the app and lets the password be revealed', () => {
    render(
      <LoginScreen
        api={{ login: vi.fn() }}
        onSignedIn={vi.fn()}
        onStep={vi.fn()}
        notice={strings.errors.sessionEnded}
      />,
    );
    expect(screen.getAllByRole('status')[0]?.textContent).toBe(strings.errors.sessionEnded);
    const toggle = screen.getAllByRole('button', { name: strings.login.showPassword })[0];
    fireEvent.click(toggle as HTMLElement);
    const field = screen.getAllByLabelText(strings.login.password)[0] as HTMLInputElement;
    expect(field.type).toBe('text');
    expect(field.dir).toBe('auto');
  });
});

describe('the install guidance on the login screen (design V7)', () => {
  const card = () => screen.queryByRole('region', { name: strings.install.title });
  const show = (kind: 'ios' | 'in-app' | 'prompt') =>
    render(
      <LoginScreen
        api={{ login: vi.fn() }}
        onSignedIn={vi.fn()}
        onStep={vi.fn()}
        install={fakeInstall(kind)}
      />,
    );

  it.each(['ios', 'in-app'] as const)('shows collapsed for %s, before signing in', (kind) => {
    show(kind);
    expect(card()?.querySelector('details')?.open).toBe(false);
  });

  it('stays out of the way elsewhere', () => {
    show('prompt');
    expect(card()).toBeNull();
  });
});
