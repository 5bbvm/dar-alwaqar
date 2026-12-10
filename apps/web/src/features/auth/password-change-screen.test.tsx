import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiFailure, ApiResult, CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import type { ShellMessage } from '../shell/types.ts';
import { PasswordChangeScreen } from './password-change-screen.tsx';

const USER: CurrentUser = {
  personId: 'a'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'teacher',
  roles: ['teacher'],
  mustChangePassword: false,
};
const OK: ApiResult<CurrentUser> = { ok: true, data: USER };
const problem = (
  status: number,
  code: string | undefined,
  extra: Partial<Extract<ApiFailure, { kind: 'problem' }>> = {},
): ApiResult<CurrentUser> => ({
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

const NEW = 'a long fresh phrase';

function setup(
  changes: ApiResult<CurrentUser>[] = [],
  reauths: ApiResult<CurrentUser>[] = [],
  signOuts: ShellMessage[] = [],
) {
  const changePassword = vi.fn(async () => changes.shift() ?? OK);
  const reauth = vi.fn(async () => reauths.shift() ?? OK);
  const onChanged = vi.fn();
  // A sign-out that succeeds replaces the page, so its promise never settles.
  const onSignOut = vi.fn(
    (): Promise<ShellMessage> =>
      signOuts.length > 0
        ? Promise.resolve(signOuts.shift() as ShellMessage)
        : new Promise(() => undefined),
  );
  render(
    <PasswordChangeScreen
      api={{ changePassword, reauth }}
      onChanged={onChanged}
      onSignOut={onSignOut}
      wait={async () => {}}
    />,
  );
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  const type = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });
  const fill = (password = NEW, confirm = password) => {
    type(strings.passwordChange.newPassword, password);
    type(strings.passwordChange.confirm, confirm);
  };
  const press = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
  };
  return { changePassword, reauth, onChanged, onSignOut, field, type, fill, press };
}

describe('PasswordChangeScreen', () => {
  it('focuses the heading and shows the intro', () => {
    setup();
    expect(document.activeElement?.textContent).toBe(strings.passwordChange.title);
    expect(screen.getByText(strings.passwordChange.intro)).toBeTruthy();
  });

  it('marks the length rule live, counting code points as the server does', () => {
    const { type } = setup();
    const rule = () => screen.getByText(strings.passwordChange.ruleLength).closest('li');
    type(strings.passwordChange.newPassword, '1234567');
    expect(rule()?.className).toContain('text-danger');
    type(strings.passwordChange.newPassword, '12345678');
    expect(rule()?.className).toContain('text-primary');
  });

  it('changes the password and hands the user on', async () => {
    const { changePassword, onChanged, fill, press } = setup();
    fill();
    await press(strings.passwordChange.submit);
    expect(changePassword).toHaveBeenCalledWith(NEW);
    expect(onChanged).toHaveBeenCalledWith(USER);
  });

  it('catches a mismatch at the confirmation field without sending', async () => {
    const { changePassword, field, fill, press } = setup();
    fill(NEW, `${NEW}x`);
    await press(strings.passwordChange.submit);
    expect(changePassword).not.toHaveBeenCalled();
    expect(screen.getByText(strings.passwordChange.mismatch)).toBeTruthy();
    expect(document.activeElement).toBe(field(strings.passwordChange.confirm));
  });

  it('refuses a short password at the field without sending', async () => {
    const { changePassword, fill, press } = setup();
    fill('short');
    await press(strings.passwordChange.submit);
    expect(changePassword).not.toHaveBeenCalled();
    expect(screen.getByText(strings.passwordIssues.tooShort)).toBeTruthy();
  });

  it('lists every rejected rule at once and marks the checklist', async () => {
    const { fill, press } = setup([
      problem(422, 'password_rejected', { issues: ['common', 'contains_context'] }),
    ]);
    fill();
    await press(strings.passwordChange.submit);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(strings.passwordIssues.common);
    expect(alert.textContent).toContain(strings.passwordIssues.containsContext);
    expect(screen.getByText(strings.passwordChange.ruleCommon).closest('li')?.className).toContain(
      'text-danger',
    );
  });

  it('says the password is not accepted when the server names no rule', async () => {
    const { fill, press } = setup([problem(422, 'password_rejected')]);
    fill();
    await press(strings.passwordChange.submit);
    expect(screen.getByRole('alert').textContent).toBe(strings.passwordIssues.rejected);
  });

  it('asks for the temporary password once on reauth_required, then repeats the change', async () => {
    const { changePassword, reauth, onChanged, field, type, fill, press } = setup([
      problem(403, 'reauth_required'),
    ]);
    fill();
    await press(strings.passwordChange.submit);
    expect(screen.getByText(strings.passwordChange.reauthPrompt)).toBeTruthy();
    expect(document.activeElement).toBe(field(strings.passwordChange.reauthField));
    type(strings.passwordChange.reauthField, 'temporary pass');
    await press(strings.passwordChange.reauthSubmit);
    expect(reauth).toHaveBeenCalledWith('temporary pass');
    expect(changePassword).toHaveBeenCalledTimes(2);
    expect(changePassword).toHaveBeenLastCalledWith(NEW);
    expect(onChanged).toHaveBeenCalledWith(USER);
  });

  it('stays on the reauth step when the temporary password is wrong', async () => {
    const { onChanged, field, type, fill, press } = setup(
      [problem(403, 'reauth_required')],
      [problem(401, 'invalid_credentials')],
    );
    fill();
    await press(strings.passwordChange.submit);
    type(strings.passwordChange.reauthField, 'wrong');
    await press(strings.passwordChange.reauthSubmit);
    expect(screen.getByText(strings.passwordChange.reauthWrong)).toBeTruthy();
    expect(field(strings.passwordChange.reauthField).value).toBe('');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('shows the throttle countdown on a 429', async () => {
    const { fill, press } = setup([problem(429, 'too_many_attempts', { retryAfterSeconds: 90 })]);
    fill();
    await press(strings.passwordChange.submit);
    expect(screen.getByRole('alert').textContent).toBe(strings.login.throttled);
    expect(screen.getByText('1:30')).toBeTruthy();
  });

  it('shows the request ID under an unexpected error and keeps the typed values', async () => {
    const { field, fill, press } = setup([problem(500, 'internal_error')]);
    fill();
    await press(strings.passwordChange.submit);
    expect(screen.getByRole('alert').textContent).toContain('r'.repeat(32));
    expect(field(strings.passwordChange.newPassword).value).toBe(NEW);
  });

  it('leaves a 401 to the app, which goes to login', async () => {
    const { onChanged, fill, press } = setup([problem(401, 'unauthenticated')]);
    fill();
    await press(strings.passwordChange.submit);
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clears a field error as soon as the field is edited', async () => {
    const { type, fill, press } = setup();
    fill(NEW, 'other words');
    await press(strings.passwordChange.submit);
    type(strings.passwordChange.confirm, NEW);
    expect(screen.queryByText(strings.passwordChange.mismatch)).toBeNull();
  });

  it('offers a quiet sign-out that stays busy while the page is replaced', async () => {
    const { onSignOut, press } = setup();
    await press(strings.passwordChange.signOut);
    expect(onSignOut).toHaveBeenCalledOnce();
    const busy = document.querySelector('button[aria-busy="true"]');
    expect(busy?.textContent).toContain(strings.passwordChange.signOut);
  });

  it('shows a failed sign-out on the screen, with its reference', async () => {
    const failed = { text: strings.shell.signOutFailed, requestId: 'q'.repeat(32) };
    const { onSignOut, press, fill, changePassword } = setup([], [], [failed]);
    await press(strings.passwordChange.signOut);
    expect(screen.getByRole('alert').textContent).toContain(strings.shell.signOutFailed);
    expect(screen.getByText('q'.repeat(32))).toBeTruthy();
    // The screen is usable again: the change can still be made.
    fill();
    await press(strings.passwordChange.submit);
    expect(changePassword).toHaveBeenCalledOnce();
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
