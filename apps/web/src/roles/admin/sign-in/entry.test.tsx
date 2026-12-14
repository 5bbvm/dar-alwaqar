import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PendingStep } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import {
  ADMIN,
  CREATION_OPTIONS,
  ceremonyError,
  fakeCredentials,
  fakeStepApi,
  ok,
  PLAIN_CODES,
  problem,
  RECOVERY_CODES,
  REQUEST_OPTIONS,
  TOTP,
} from '../../../testing/api.ts';
import SignInStep from './entry.tsx';

const VERIFY: PendingStep = { stage: 'verify', factors: ['passkey', 'totp', 'code'] };
const ENROL: PendingStep = { stage: 'enroll', factors: ['totp', 'passkey'] };
const RECOVERING: PendingStep = { stage: 'verify', factors: ['code'] };
// A code as the server stores it (normalised), and the same code as it is shown (grouped).
const CODE = PLAIN_CODES[0] as string;

function setup(
  step: PendingStep,
  {
    passkeys = true,
    touch = false,
    strict = false,
    prepare,
  }: {
    passkeys?: boolean;
    touch?: boolean;
    strict?: boolean;
    /** Sets answers before the first render, for calls made on mount. */
    prepare?: (api: ReturnType<typeof fakeStepApi>) => void;
  } = {},
) {
  const api = fakeStepApi();
  prepare?.(api);
  const credentials = fakeCredentials();
  const events = { onSignedIn: vi.fn(), onEnded: vi.fn(), onCancel: vi.fn() };
  const tree = (
    <SignInStep
      api={api}
      step={step}
      credentials={passkeys ? credentials : null}
      touch={touch}
      wait={async () => undefined}
      {...events}
    />
  );
  const view = render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return { api, credentials, unmount: view.unmount, ...events };
}

const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = async (label: string, value: string, button: string) => {
  type(label, value);
  await click(button);
};
const alertText = () => screen.getAllByRole('alert').map((node) => node.textContent);

describe('the verify screen (design 4.1)', () => {
  it('offers the passkey first, then the app code, then a recovery code, and focuses the title', () => {
    setup(VERIFY);
    expect(document.activeElement?.textContent).toBe(strings.mfa.verifyTitle);
    const buttons = screen.getAllByRole('button').map((node) => node.textContent);
    expect(buttons.indexOf(strings.mfa.passkeySignIn)).toBeLessThan(
      buttons.indexOf(strings.mfa.confirm),
    );
    expect(buttons).toContain(strings.mfa.useRecoveryCode);
    expect(screen.getByLabelText(strings.mfa.appCode).getAttribute('autocomplete')).toBe(
      'one-time-code',
    );
  });

  it('shows only what the server offers', () => {
    setup({ stage: 'verify', factors: ['totp'] });
    expect(screen.queryByRole('button', { name: strings.mfa.passkeySignIn })).toBeNull();
    expect(screen.queryByRole('button', { name: strings.mfa.useRecoveryCode })).toBeNull();
    expect(screen.getByLabelText(strings.mfa.appCode)).toBeTruthy();
  });

  it('signs in with a passkey, asking fresh options each time', async () => {
    const { api, credentials, onSignedIn } = setup(VERIFY);
    api.mfaPasskeyOptions.mockResolvedValue(ok(REQUEST_OPTIONS));
    credentials.get.mockRejectedValueOnce(ceremonyError('NotAllowedError'));
    await click(strings.mfa.passkeySignIn);
    expect(alertText()).toContain(strings.mfa.passkeyCancelled);
    expect(api.mfaPasskey).not.toHaveBeenCalled();

    api.mfaPasskey.mockResolvedValueOnce(ok(ADMIN));
    await click(strings.mfa.passkeySignIn);
    expect(api.mfaPasskeyOptions).toHaveBeenCalledTimes(2);
    expect(api.mfaPasskey.mock.calls[0]?.[0]).toMatchObject({ id: 'AQID', type: 'public-key' });
    expect(onSignedIn).toHaveBeenCalledWith(ADMIN);
  });

  it('says so when the server refuses the passkey, or the device cannot use it', async () => {
    const { api, credentials } = setup(VERIFY);
    api.mfaPasskeyOptions.mockResolvedValue(ok(REQUEST_OPTIONS));
    api.mfaPasskey.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    await click(strings.mfa.passkeySignIn);
    expect(alertText()).toContain(strings.mfa.passkeyRejected);
    credentials.get.mockRejectedValueOnce(ceremonyError('SecurityError'));
    await click(strings.mfa.passkeySignIn);
    expect(alertText()).toContain(strings.mfa.passkeyUnusable);
  });

  it('reads the app code in any digit script, and clears a wrong one', async () => {
    const { api, onSignedIn } = setup(VERIFY);
    api.mfaTotp.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    await submit(strings.mfa.appCode, '١٢٣٤٥٦', strings.mfa.confirm);
    expect(api.mfaTotp).toHaveBeenCalledWith('123456');
    expect(alertText()).toContain(strings.mfa.appCodeWrong);
    expect((screen.getByLabelText(strings.mfa.appCode) as HTMLInputElement).value).toBe('');

    api.mfaTotp.mockResolvedValueOnce(ok(ADMIN));
    await submit(strings.mfa.appCode, '654321', strings.mfa.confirm);
    expect(onSignedIn).toHaveBeenCalledWith(ADMIN);
  });

  it('enables «تأكيد» at six digits only, and refuses a short code sent with Enter', async () => {
    const { api } = setup(VERIFY);
    type(strings.mfa.appCode, '12345');
    const confirm = screen.getByRole('button', { name: strings.mfa.confirm });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      fireEvent.submit(
        screen.getByLabelText(strings.mfa.appCode).closest('form') as HTMLFormElement,
      );
    });
    expect(api.mfaTotp).not.toHaveBeenCalled();
    expect(alertText()).toContain(strings.mfa.appCodeWrong);
  });

  it('keeps the passkey usable while the codes wait out a throttle (Q1)', async () => {
    const { api } = setup(VERIFY);
    api.mfaTotp.mockResolvedValueOnce(problem(429, 'too_many_attempts', 3600));
    await submit(strings.mfa.appCode, '123456', strings.mfa.confirm);
    expect(screen.getByText('1:00:00')).toBeTruthy();
    expect(screen.getByText(strings.mfa.passkeyNow)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: strings.mfa.confirm }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(
      screen
        .getByRole('button', { name: strings.mfa.useRecoveryCode })
        .getAttribute('aria-disabled'),
    ).toBe('true');
    expect(
      screen.getByRole('button', { name: strings.mfa.passkeySignIn }).getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
  ])('returns to the login form when the step is dead (%i)', async (status, code) => {
    const { api, onEnded } = setup(VERIFY);
    api.mfaTotp.mockResolvedValueOnce(problem(status, code));
    await submit(strings.mfa.appCode, '123456', strings.mfa.confirm);
    expect(onEnded).toHaveBeenCalledWith(strings.mfa.dead);
  });

  it('shows the generic messages for other failures', async () => {
    setup(VERIFY);
    await submit(strings.mfa.appCode, '123456', strings.mfa.confirm);
    expect(alertText()).toContain(strings.errors.offline);
  });

  it('falls back to the app code where passkeys are not supported', () => {
    setup(VERIFY, { passkeys: false });
    expect(screen.getByText(strings.mfa.passkeyUnsupported)).toBeTruthy();
    expect(screen.queryByRole('button', { name: strings.mfa.passkeySignIn })).toBeNull();
    // A recovery code would end both factors into an enrolment this browser cannot finish.
    expect(screen.queryByRole('button', { name: strings.mfa.useRecoveryCode })).toBeNull();
  });

  it('never spends an enrolment code where passkeys are not supported (phase recovering)', () => {
    const { api } = setup(RECOVERING, { passkeys: false });
    expect(screen.getByRole('heading', { name: strings.mfa.enrolmentTitle })).toBeTruthy();
    expect(screen.getByText(strings.mfa.enrolNoPasskeys)).toBeTruthy();
    expect(screen.queryByLabelText(strings.mfa.enrolmentField)).toBeNull();
    expect(screen.getByRole('button', { name: strings.mfa.cancel })).toBeTruthy();
    expect(api.mfaCode).not.toHaveBeenCalled();
  });

  it('ends the step on «إلغاء»', async () => {
    const { onCancel } = setup(VERIFY);
    await click(strings.mfa.cancel);
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe('the code screen (design 4.2)', () => {
  it('in phase active, takes a recovery code and can go back', async () => {
    const { api } = setup(VERIFY);
    await click(strings.mfa.useRecoveryCode);
    expect(document.activeElement?.textContent).toBe(strings.mfa.recoveryTitle);
    expect(screen.getByText(strings.mfa.recoveryWarning)).toBeTruthy();
    type(strings.mfa.recoveryField, 'abc');
    expect(
      screen.getByRole('button', { name: strings.mfa.continue }).getAttribute('aria-disabled'),
    ).toBe('true');
    await act(async () => {
      fireEvent.submit(
        screen.getByLabelText(strings.mfa.recoveryField).closest('form') as HTMLFormElement,
      );
    });
    expect(api.mfaCode).not.toHaveBeenCalled();
    expect(screen.getByText(strings.mfa.codeLength)).toBeTruthy();
    // 26 characters once normalised (spaces and hyphens dropped) enable it.
    type(strings.mfa.recoveryField, `${CODE.slice(0, 10)} - ${CODE.slice(10)}`);
    expect(
      screen.getByRole('button', { name: strings.mfa.continue }).getAttribute('aria-disabled'),
    ).toBeNull();
    await click(strings.mfa.back);
    expect(screen.getByRole('button', { name: strings.mfa.passkeySignIn })).toBeTruthy();
  });

  it('sends the code normalised, keeps a wrong one for correction, and opens enrolment', async () => {
    const { api } = setup(VERIFY);
    await click(strings.mfa.useRecoveryCode);
    api.mfaCode.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    const typed = `${CODE.slice(0, 13).toLowerCase()}-${CODE.slice(13)}`;
    await submit(strings.mfa.recoveryField, typed, strings.mfa.continue);
    expect(api.mfaCode).toHaveBeenCalledWith(CODE);
    expect(alertText()).toContain(strings.mfa.codeWrong);
    expect((screen.getByLabelText(strings.mfa.recoveryField) as HTMLInputElement).value).toBe(
      typed,
    );

    api.mfaCode.mockResolvedValueOnce(ok({ stage: 'enroll', factors: ['totp', 'passkey'] }));
    await click(strings.mfa.continue);
    expect(screen.getByRole('heading', { name: strings.mfa.enrolTitle })).toBeTruthy();
    expect(screen.getByText(strings.mfa.enrolIntroAfterCode)).toBeTruthy();
  });

  it('in phase recovering, opens at once with the enrolment wording and no way back', () => {
    setup(RECOVERING);
    expect(document.activeElement?.textContent).toBe(strings.mfa.enrolmentTitle);
    expect(screen.getByText(strings.mfa.enrolmentWarning)).toBeTruthy();
    expect(screen.getByLabelText(strings.mfa.enrolmentField)).toBeTruthy();
    expect(screen.queryByRole('button', { name: strings.mfa.back })).toBeNull();
  });

  it('after an enrolment code, asks before «إلغاء» and warns when the step dies', async () => {
    const { api, onCancel, onEnded } = setup(RECOVERING);
    api.mfaCode.mockResolvedValueOnce(ok({ stage: 'enroll', factors: ['totp', 'passkey'] }));
    await submit(strings.mfa.enrolmentField, CODE, strings.mfa.continue);
    await click(strings.mfa.cancel);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByText(strings.mfa.cancelEnrolPrompt)).toBeTruthy();
    await click(strings.mfa.keepEnrolling);
    expect(screen.queryByText(strings.mfa.cancelEnrolPrompt)).toBeNull();
    await click(strings.mfa.cancel);
    await click(strings.mfa.cancelEnrol);
    expect(onCancel).toHaveBeenCalledOnce();

    api.enrolPasskeyOptions.mockResolvedValueOnce(problem(401, 'unauthenticated'));
    await click(strings.mfa.passkeyCreate);
    expect(onEnded).toHaveBeenCalledWith(strings.mfa.deadEnrolment);
  });

  it('throttles the code form with a countdown', async () => {
    const { api } = setup(RECOVERING);
    api.mfaCode.mockResolvedValueOnce(problem(429, 'too_many_attempts', 90));
    await submit(strings.mfa.enrolmentField, CODE, strings.mfa.continue);
    expect(screen.getByText('1:30')).toBeTruthy();
  });

  it('keeps one codes throttle across the code and verify screens (design 4.1 B4)', async () => {
    const { api } = setup(VERIFY);
    await click(strings.mfa.useRecoveryCode);
    api.mfaCode.mockResolvedValueOnce(problem(429, 'too_many_attempts', 90));
    await submit(strings.mfa.recoveryField, CODE, strings.mfa.continue);
    expect(screen.getByText('1:30')).toBeTruthy();
    await click(strings.mfa.back);
    // Back on the verify screen, the app code still waits, and says why.
    expect(screen.getByText('1:30')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: strings.mfa.confirm }).getAttribute('aria-disabled'),
    ).toBe('true');
    await submit(strings.mfa.appCode, '123456', strings.mfa.confirm);
    expect(api.mfaTotp).not.toHaveBeenCalled();
  });
});

describe('enrolment (design 4.3)', () => {
  it('registers a passkey, then the app, then shows the codes; the session waits for «متابعة»', async () => {
    const { api, credentials, onSignedIn } = setup(ENROL, { strict: true });
    expect(screen.getByRole('list', { name: strings.mfa.stepsLabel })).toBeTruthy();
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    api.enrolPasskey.mockResolvedValueOnce(ok({ stage: 'enroll', remaining: ['totp'] }));
    api.enrolTotp.mockResolvedValue(ok(TOTP));
    await click(strings.mfa.passkeyCreate);
    expect(credentials.create).toHaveBeenCalledOnce();
    expect(api.enrolPasskey.mock.calls[0]?.[0]).toMatchObject({ clientExtensionResults: {} });
    expect(screen.getByRole('status').textContent).toBe(strings.mfa.passkeyCreated);

    // The secret is asked for once, also under StrictMode's double effect.
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
    expect(api.enrolTotp).toHaveBeenCalledOnce();
    expect(screen.queryByRole('link', { name: strings.mfa.openInApp })).toBeNull();

    api.enrolTotpConfirm.mockResolvedValueOnce(
      ok({ stage: 'complete', user: ADMIN, recoveryCodes: [...RECOVERY_CODES] }),
    );
    await submit(strings.mfa.appConfirmField, '123456', strings.mfa.confirm);
    expect(api.enrolTotpConfirm).toHaveBeenCalledWith('123456');
    expect(screen.getByRole('heading', { name: strings.mfa.codesTitle })).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText(strings.mfa.savedCodes));
    await click(strings.mfa.continue);
    expect(onSignedIn).toHaveBeenCalledWith(ADMIN);
  });

  it('goes on when the browser says this step already staged the passkey', async () => {
    const { api, credentials } = setup(ENROL);
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    api.enrolTotp.mockResolvedValue(ok(TOTP));
    credentials.create.mockRejectedValueOnce(ceremonyError('InvalidStateError'));
    await click(strings.mfa.passkeyCreate);
    expect(api.enrolPasskey).not.toHaveBeenCalled();
    expect(screen.getByText(strings.mfa.passkeyRegisteredHere)).toBeTruthy();
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
  });

  it('returns to the passkey step if the app confirmation says one is still owed', async () => {
    const { api } = setup(
      { stage: 'enroll', factors: ['totp'] },
      { prepare: (fake) => fake.enrolTotp.mockResolvedValue(ok(TOTP)) },
    );
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
    api.enrolTotpConfirm.mockResolvedValueOnce(ok({ stage: 'enroll', remaining: ['passkey'] }));
    await submit(strings.mfa.appConfirmField, '123456', strings.mfa.confirm);
    expect(screen.getByRole('button', { name: strings.mfa.passkeyCreate })).toBeTruthy();
  });

  it('believes a registered-here answer once: refuted, it is an error and never a new secret', async () => {
    const { api, credentials } = setup(ENROL);
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    api.enrolTotp.mockResolvedValue(ok(TOTP));
    credentials.create.mockRejectedValue(ceremonyError('InvalidStateError'));
    await click(strings.mfa.passkeyCreate);
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
    // The app is confirmed, but the server still owes the passkey: the claim was wrong.
    api.enrolTotpConfirm.mockResolvedValueOnce(ok({ stage: 'enroll', remaining: ['passkey'] }));
    await submit(strings.mfa.appConfirmField, '123456', strings.mfa.confirm);
    await click(strings.mfa.passkeyCreate);
    expect(alertText()).toContain(strings.mfa.passkeyCreateFailed);
    expect(screen.getByRole('button', { name: strings.mfa.passkeyCreate })).toBeTruthy();
    expect(api.enrolTotp).toHaveBeenCalledOnce();
  });

  it('does not believe a registered-here answer once the app is set up', async () => {
    const { api, credentials } = setup({ stage: 'enroll', factors: ['passkey'] });
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    credentials.create.mockRejectedValueOnce(ceremonyError('InvalidStateError'));
    await click(strings.mfa.passkeyCreate);
    expect(alertText()).toContain(strings.mfa.passkeyCreateFailed);
    expect(screen.queryByRole('img', { name: strings.mfa.qrLabel })).toBeNull();
    expect(api.enrolTotp).not.toHaveBeenCalled();
  });

  it("closes the browser's passkey sheet when the step goes away", async () => {
    const { api, credentials, unmount } = setup(ENROL);
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    credentials.create.mockImplementationOnce(() => new Promise(() => undefined));
    await click(strings.mfa.passkeyCreate);
    const signal = credentials.create.mock.calls[0]?.[0]?.signal;
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('never puts a secret or a code in storage, the address or the title (plan §2)', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const secrets = [TOTP.secret, TOTP.uri, CODE, ...PLAIN_CODES, ...RECOVERY_CODES];
    const exposed = (): string[] => {
      const places = [
        window.location.href,
        document.title,
        ...Object.entries({ ...localStorage }).flat(),
        ...Object.entries({ ...sessionStorage }).flat(),
      ];
      return secrets.filter((secret) => places.some((place) => place.includes(secret)));
    };
    const { api } = setup(RECOVERING);
    api.mfaCode.mockResolvedValueOnce(ok({ stage: 'enroll', factors: ['totp', 'passkey'] }));
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    api.enrolPasskey.mockResolvedValueOnce(ok({ stage: 'enroll', remaining: ['totp'] }));
    api.enrolTotp.mockResolvedValue(ok(TOTP));
    api.enrolTotpConfirm.mockResolvedValueOnce(
      ok({ stage: 'complete', user: ADMIN, recoveryCodes: [...RECOVERY_CODES] }),
    );
    await submit(strings.mfa.enrolmentField, CODE, strings.mfa.continue);
    expect(exposed()).toEqual([]);
    await click(strings.mfa.passkeyCreate);
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
    await click(strings.mfa.manualToggle);
    expect(exposed()).toEqual([]);
    await submit(strings.mfa.appConfirmField, '123456', strings.mfa.confirm);
    expect(screen.getByRole('heading', { name: strings.mfa.codesTitle })).toBeTruthy();
    expect(exposed()).toEqual([]);
  });

  it('says why a passkey was not created, and lets it be tried again', async () => {
    const { api, credentials } = setup(ENROL);
    api.enrolPasskeyOptions.mockResolvedValue(ok(CREATION_OPTIONS));
    credentials.create.mockRejectedValueOnce(ceremonyError('NotAllowedError'));
    await click(strings.mfa.passkeyCreate);
    expect(alertText()).toContain(strings.mfa.passkeyCreateCancelled);
    api.enrolPasskey.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    await click(strings.mfa.passkeyCreate);
    expect(alertText()).toContain(strings.mfa.passkeyCreateFailed);
  });

  it('blocks enrolment where passkeys are not supported', () => {
    const { api } = setup(ENROL, { passkeys: false });
    expect(screen.getByText(strings.mfa.enrolNoPasskeys)).toBeTruthy();
    expect(screen.queryByRole('button', { name: strings.mfa.passkeyCreate })).toBeNull();
    expect(api.enrolTotp).not.toHaveBeenCalled();
  });

  it('cancels a first enrolment without asking', async () => {
    const { onCancel } = setup(ENROL);
    await click(strings.mfa.cancel);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('asks for the secret again only on «إعادة المحاولة»', async () => {
    const { api } = setup({ stage: 'enroll', factors: ['totp'] });
    await screen.findByRole('button', { name: strings.errors.retry });
    await click(strings.errors.retry);
    expect(api.enrolTotp).toHaveBeenCalledTimes(2);
    expect(alertText()).toContain(strings.errors.offline);
  });

  it('offers the app link on a touch device, and the key by hand on request', async () => {
    setup(
      { stage: 'enroll', factors: ['totp'] },
      { touch: true, prepare: (fake) => fake.enrolTotp.mockResolvedValue(ok(TOTP)) },
    );
    const link = await screen.findByRole('link', { name: strings.mfa.openInApp });
    expect(link.getAttribute('href')).toBe(TOTP.uri);
    const toggle = screen.getByRole('button', { name: strings.mfa.manualToggle });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeTruthy();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await click(strings.mfa.copyKey);
    expect(writeText).toHaveBeenCalledWith(TOTP.secret);
    expect(screen.getByText(strings.mfa.keyCopied)).toBeTruthy();
  });

  it('clears a wrong confirmation code and keeps the secret', async () => {
    const { api } = setup(
      { stage: 'enroll', factors: ['totp'] },
      { prepare: (fake) => fake.enrolTotp.mockResolvedValue(ok(TOTP)) },
    );
    await screen.findByRole('img', { name: strings.mfa.qrLabel });
    api.enrolTotpConfirm.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    await submit(strings.mfa.appConfirmField, '123456', strings.mfa.confirm);
    expect(alertText()).toContain(strings.mfa.appConfirmWrong);
    expect(api.enrolTotp).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect((screen.getByLabelText(strings.mfa.appConfirmField) as HTMLInputElement).value).toBe(
        '',
      ),
    );
  });
});
