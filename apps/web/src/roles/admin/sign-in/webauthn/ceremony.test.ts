import { describe, expect, it } from 'vitest';
import {
  CREATION_OPTIONS,
  ceremonyError,
  fakeCredentials,
  REQUEST_OPTIONS,
} from '../../../../testing/api.ts';
import { createPasskey, failureOf, getPasskey, passkeysSupported } from './ceremony.ts';

/** Stands in for the browser's PublicKeyCredential constructor. */
class FakePublicKeyCredential {}

describe('passkey ceremonies', () => {
  it('detects support from the scope', () => {
    expect(
      passkeysSupported({
        PublicKeyCredential: FakePublicKeyCredential,
        navigator: { credentials: {} },
      }),
    ).toBe(true);
    expect(passkeysSupported({ navigator: { credentials: {} } })).toBe(false);
    expect(passkeysSupported({ PublicKeyCredential: FakePublicKeyCredential, navigator: {} })).toBe(
      false,
    );
  });

  it.each([
    ['NotAllowedError', 'cancelled'],
    ['AbortError', 'cancelled'],
    ['InvalidStateError', 'exists'],
    ['NotSupportedError', 'unsupported'],
    ['SecurityError', 'failed'],
    ['TypeError', 'failed'],
  ])('maps %s to %s', (name, reason) => {
    expect(failureOf(ceremonyError(name))).toBe(reason);
  });

  it('maps a non-error throw to failed', () => {
    expect(failureOf('boom')).toBe('failed');
    expect(failureOf(null)).toBe('failed');
  });

  it('registers with the options as sent and returns the server JSON (7.1-s2)', async () => {
    const credentials = fakeCredentials();
    const result = await createPasskey(credentials, CREATION_OPTIONS);
    expect(result).toMatchObject({ ok: true, value: { id: 'AQID', type: 'public-key' } });
    const sent = credentials.create.mock.calls[0]?.[0];
    expect(sent?.publicKey?.authenticatorSelection?.userVerification).toBe('required');
    expect(sent?.publicKey?.excludeCredentials).toHaveLength(1);
  });

  it('signs in with the options as sent (7.2-s2)', async () => {
    const credentials = fakeCredentials();
    const result = await getPasskey(credentials, REQUEST_OPTIONS);
    expect(result).toMatchObject({ ok: true, value: { response: { userHandle: 'Cg' } } });
    expect(credentials.get.mock.calls[0]?.[0]?.publicKey?.userVerification).toBe('required');
  });

  it('reports a thrown ceremony by its outcome', async () => {
    const credentials = fakeCredentials();
    credentials.create.mockRejectedValueOnce(ceremonyError('InvalidStateError'));
    expect(await createPasskey(credentials, CREATION_OPTIONS)).toEqual({
      ok: false,
      reason: 'exists',
    });
    credentials.get.mockRejectedValueOnce(ceremonyError('NotAllowedError'));
    expect(await getPasskey(credentials, REQUEST_OPTIONS)).toEqual({
      ok: false,
      reason: 'cancelled',
    });
  });

  it('fails on anything but a public-key credential, and on undecodable options', async () => {
    const credentials = fakeCredentials();
    credentials.get.mockResolvedValueOnce(null);
    expect(await getPasskey(credentials, REQUEST_OPTIONS)).toEqual({ ok: false, reason: 'failed' });
    credentials.get.mockResolvedValueOnce({ type: 'password', id: 'x', rawId: new ArrayBuffer(1) });
    expect(await getPasskey(credentials, REQUEST_OPTIONS)).toEqual({ ok: false, reason: 'failed' });
    expect(await getPasskey(credentials, { ...REQUEST_OPTIONS, challenge: 'not base64!' })).toEqual(
      { ok: false, reason: 'failed' },
    );
  });
});
