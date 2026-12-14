import { describe, expect, it } from 'vitest';
import {
  assertedCredential,
  CREATION_OPTIONS,
  createdCredential,
  REQUEST_OPTIONS,
} from '../../../../testing/api.ts';
import {
  assertionJson,
  creationOptions,
  fromBase64Url,
  registrationJson,
  requestOptions,
  toBase64Url,
} from './codec.ts';

const list = (value: BufferSource | undefined): number[] =>
  value === undefined
    ? []
    : [...new Uint8Array(value instanceof ArrayBuffer ? value : value.buffer)];

describe('base64url', () => {
  it('round-trips every byte value without padding', () => {
    const all = new Uint8Array(256).map((_, index) => index);
    const text = toBase64Url(all);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect([...fromBase64Url(text)]).toEqual([...all]);
    expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
  });

  it('reads a view at its offset, not its whole buffer', () => {
    const view = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
    expect(toBase64Url(view)).toBe(toBase64Url(new Uint8Array([2, 3])));
  });

  it('refuses anything that is not base64url', () => {
    expect(() => fromBase64Url('ab+/')).toThrow();
    expect(() => fromBase64Url('ab==')).toThrow();
  });
});

describe('the options, passed through as sent (L3-7.1-s2, L3-7.2-s2)', () => {
  it('keeps every sign-in option and decodes only the binary fields', () => {
    const options = requestOptions(REQUEST_OPTIONS);
    expect(options.rpId).toBe('localhost');
    expect(options.userVerification).toBe('required');
    expect(options.timeout).toBe(60000);
    expect(list(options.challenge)).toEqual([...fromBase64Url(REQUEST_OPTIONS.challenge)]);
    expect(options.allowCredentials?.[0]?.transports).toEqual(['internal']);
    expect(list(options.allowCredentials?.[0]?.id)).toEqual([...new TextEncoder().encode('cred')]);
    expect(Object.keys(options).sort()).toEqual(
      ['allowCredentials', 'challenge', 'rpId', 'timeout', 'userVerification'].sort(),
    );
  });

  it('keeps every registration option, user verification and the exclude list included', () => {
    const options = creationOptions(CREATION_OPTIONS);
    expect(options.rp).toEqual({ id: 'localhost', name: 'Dar' });
    expect(list(options.user.id)).toEqual([...new TextEncoder().encode('user')]);
    expect(options.pubKeyCredParams).toEqual([{ type: 'public-key', alg: -7 }]);
    expect(options.authenticatorSelection).toEqual({
      residentKey: 'discouraged',
      userVerification: 'required',
    });
    expect(options.attestation).toBe('none');
    expect(options.excludeCredentials?.map((item) => list(item.id))).toEqual([
      [...new TextEncoder().encode('cred')],
    ]);
    expect(options.excludeCredentials?.[0]).not.toHaveProperty('transports');
    // Every member the server sent reaches the browser, and nothing else (P2 review).
    expect(options.timeout).toBe(60000);
    expect(list(options.challenge)).toEqual([...fromBase64Url(CREATION_OPTIONS.challenge)]);
    expect(options.user.name).toBe('admin');
    expect(options.user.displayName).toBe('admin');
    expect(Object.keys(options).sort()).toEqual(Object.keys(CREATION_OPTIONS).sort());
    expect(Object.keys(options.user).sort()).toEqual(Object.keys(CREATION_OPTIONS.user).sort());
  });
});

describe('the credential JSON the server reads', () => {
  it('builds a registration with only the members the server knows', () => {
    const json = registrationJson(createdCredential());
    expect(json).toEqual({
      id: 'AQID',
      rawId: 'AQID',
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: 'BAU',
        attestationObject: 'Bgc',
        transports: ['internal', 'hybrid'],
      },
    });
  });

  it('drops unknown transports, caps them at eight, and nulls an unknown attachment', () => {
    const credential = createdCredential();
    const json = registrationJson({
      ...credential,
      authenticatorAttachment: 'elsewhere',
      response: {
        ...credential.response,
        getTransports: () => ['usb', 'smoke-signal', ...Array<string>(10).fill('nfc')],
      },
    });
    expect(json.response.transports).toEqual(['usb', ...Array<string>(7).fill('nfc')]);
    expect(json.authenticatorAttachment).toBeNull();
    const bare = registrationJson({
      id: 'x',
      rawId: new ArrayBuffer(1),
      response: { clientDataJSON: new ArrayBuffer(1), attestationObject: new ArrayBuffer(1) },
    });
    expect(bare.response.transports).toEqual([]);
  });

  it('builds an assertion, with a missing user handle as null', () => {
    expect(assertionJson(assertedCredential())).toEqual({
      id: 'AQID',
      rawId: 'AQID',
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: 'BAU',
        authenticatorData: 'CA',
        signature: 'CQ',
        userHandle: 'Cg',
      },
    });
    const credential = assertedCredential();
    expect(
      assertionJson({ ...credential, response: { ...credential.response, userHandle: null } })
        .response.userHandle,
    ).toBeNull();
  });
});
