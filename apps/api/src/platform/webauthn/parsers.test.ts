// Unit tests for the strict parsers under the verifier: CBOR, DER signatures, COSE keys, authenticator
// data and client data. Every refusal must be a `WebAuthnError` with the expected code.
import { describe, expect, it } from 'vitest';
import { concatBytes, encodeCbor } from '../../testing/cbor-encode.ts';
import { createSoftAuthenticator, p1363ToDer } from '../../testing/webauthn-authenticator.ts';
import { FLAGS, MAX_CREDENTIAL_ID_BYTES, parseAuthenticatorData } from './authenticator-data.ts';
import { CBOR_LIMITS, decodeCbor, decodeCborPrefix } from './cbor.ts';
import { MAX_CLIENT_DATA_BYTES, parseClientData } from './client-data.ts';
import { importCoseKey, importStoredCoseKey } from './cose.ts';
import { derToP1363 } from './der.ts';
import { WebAuthnError, type WebAuthnErrorCode } from './errors.ts';

const bytes = (...values: number[]): Uint8Array<ArrayBuffer> => Uint8Array.from(values);
const hex = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

function throwsCode(run: () => unknown, code: WebAuthnErrorCode): void {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(WebAuthnError);
  expect((thrown as WebAuthnError).code).toBe(code);
}

async function rejectsCode(promise: Promise<unknown>, code: WebAuthnErrorCode): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof WebAuthnError && error.code === code,
  );
}

describe('CBOR decoder', () => {
  it.each<[string, string, unknown]>([
    ['0', '00', 0],
    ['23', '17', 23],
    ['24', '1818', 24],
    ['1000', '1903e8', 1000],
    ['1000000', '1a000f4240', 1_000_000],
    ['2^53 - 1', '1b001fffffffffffff', Number.MAX_SAFE_INTEGER],
    ['-1', '20', -1],
    ['-7', '26', -7],
    ['-257', '390100', -257],
    ['-(2^53 - 1)', '3b001ffffffffffffe', -Number.MAX_SAFE_INTEGER],
    ['true', 'f5', true],
    ['false', 'f4', false],
    ['text', '6449455446', 'IETF'],
    ['bytes', '4401020304', bytes(1, 2, 3, 4)],
    ['array', '83010203', [1, 2, 3]],
  ])('decodes %s', (_label, input, expected) => {
    expect(decodeCbor(hex(input))).toEqual(expected);
  });

  it('decodes maps with integer and text keys, in any order', () => {
    const value = decodeCbor(hex('a2617a01026161'));
    expect(value).toEqual(
      new Map<number | string, unknown>([
        ['z', 1],
        [2, 'a'],
      ]),
    );
  });

  it.each<[string, string, WebAuthnErrorCode]>([
    ['an integer above 2^53 - 1', '1b0020000000000000', 'cbor_unsupported'],
    ['a negative integer below -(2^53 - 1)', '3b001fffffffffffff', 'cbor_unsupported'],
    ['a tag', 'c11a514b67b0', 'cbor_unsupported'],
    ['a half float', 'f93c00', 'cbor_unsupported'],
    ['a double', 'fb3ff199999999999a', 'cbor_unsupported'],
    ['null', 'f6', 'cbor_unsupported'],
    ['undefined', 'f7', 'cbor_unsupported'],
    ['a simple value', 'f0', 'cbor_unsupported'],
    ['an indefinite-length byte string', '5f42010243030405ff', 'cbor_unsupported'],
    ['an indefinite-length array', '9f0102ff', 'cbor_unsupported'],
    ['an indefinite-length map', 'bf6161 01ff'.replace(' ', ''), 'cbor_unsupported'],
    ['a reserved additional-information value', '1c', 'cbor_unsupported'],
    ['a break code', 'ff', 'cbor_unsupported'],
    ['a map key that is a byte string', 'a1420102 01'.replace(' ', ''), 'cbor_unsupported'],
    ['a map key that is an array', 'a1810101', 'cbor_unsupported'],
    ['a duplicate map key', 'a2010201 03', 'cbor_malformed'],
    ['invalid UTF-8 text', '62c328', 'cbor_malformed'],
    ['a truncated head', '19 01'.replace(' ', ''), 'cbor_malformed'],
    ['a truncated byte string', '4401 02'.replace(' ', ''), 'cbor_malformed'],
    ['an array longer than its bytes', '8501', 'cbor_malformed'],
    ['a map longer than its bytes', 'a301', 'cbor_malformed'],
    ['empty input', '', 'cbor_malformed'],
    ['a trailing byte', '0000', 'cbor_malformed'],
  ])('refuses %s', (_label, input, code) => {
    throwsCode(() => decodeCbor(hex(input.replaceAll(' ', ''))), code);
  });

  it('refuses nesting deeper than the limit, and accepts the limit itself', () => {
    const nested = (depth: number) => hex(`${'81'.repeat(depth)}00`);
    expect(() => decodeCbor(nested(CBOR_LIMITS.maxDepth))).not.toThrow();
    throwsCode(() => decodeCbor(nested(CBOR_LIMITS.maxDepth + 1)), 'cbor_too_large');
  });

  it('refuses more items than the limit', () => {
    const count = CBOR_LIMITS.maxItems; // the array itself plus `count` items exceeds the limit
    const input = concatBytes(hex('990100'), new Uint8Array(count));
    throwsCode(() => decodeCbor(input), 'cbor_too_large');
  });

  it('refuses input larger than the byte limit before reading it', () => {
    throwsCode(() => decodeCbor(new Uint8Array(CBOR_LIMITS.maxBytes + 1)), 'cbor_too_large');
  });

  it('decodes a prefix and reports where it ends, leaving the rest to the caller', () => {
    const input = hex('8201020304');
    expect(decodeCborPrefix(input, 0)).toEqual({ value: [1, 2], end: 3 });
    expect(decodeCborPrefix(input, 3)).toEqual({ value: 3, end: 4 });
    throwsCode(() => decodeCborPrefix(input, 6), 'cbor_malformed');
    throwsCode(() => decodeCborPrefix(input, -1), 'cbor_malformed');
  });
});

describe('DER signature parser', () => {
  const scalar = (fill: number) => new Uint8Array(32).fill(fill);

  it('converts minimal encodings, with and without a sign-padding zero', () => {
    const high = concatBytes(scalar(0x80));
    const low = concatBytes(new Uint8Array(31), bytes(1));
    const raw = concatBytes(high, low);
    expect(derToP1363(p1363ToDer(raw))).toEqual(raw);
  });

  it.each<[string, string]>([
    ['not a SEQUENCE', '3106020101020101'.replace(/^31/, '31')],
    ['a long-form length', '30810602010102010101'],
    ['a length that disagrees with the input', '3007020101020101'],
    ['trailing bytes', '300602010102010100'],
    ['a negative r', '3006020180020101'],
    ['a superfluous leading zero', '300702020001020101'],
    ['a zero r', '3006020100020101'],
    ['an INTEGER of 34 bytes', `3026022200${'11'.repeat(33)}020101`],
    [
      'an r of 33 bytes without the high bit',
      `3025022100${'11'.repeat(32)}020101`.replace('022100', '022101'),
    ],
    ['a missing s', '30030201 01'.replace(' ', '')],
    ['a wrong INTEGER tag', '3006030101020101'],
    ['too short', '300402010102'],
  ])('refuses %s', (_label, input) => {
    throwsCode(() => derToP1363(hex(input)), 'der_malformed');
  });
});

describe('COSE keys', () => {
  it('imports the keys a software authenticator reports, ES256 and RS256', async () => {
    for (const alg of [-7, -257] as const) {
      const auth = await createSoftAuthenticator(alg);
      expect((await importStoredCoseKey(auth.coseKey)).alg).toBe(alg);
    }
  });

  const ec = (overrides: [number, unknown][]) => {
    const base = new Map<number, unknown>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(32).fill(1)],
      [-3, new Uint8Array(32).fill(2)],
    ]);
    for (const [key, value] of overrides) {
      if (value === undefined) base.delete(key);
      else base.set(key, value);
    }
    return base as never;
  };

  it.each<[string, [number, unknown][], WebAuthnErrorCode]>([
    ['an unsupported algorithm', [[3, -8]], 'algorithm_not_allowed'],
    ['no algorithm', [[3, undefined]], 'algorithm_not_allowed'],
    ['ES256 on an RSA key type', [[1, 3]], 'cose_key_invalid'],
    ['another curve', [[-1, 2]], 'cose_key_invalid'],
    ['a short x', [[-2, new Uint8Array(31)]], 'cose_key_invalid'],
    ['a y that is text', [[-3, 'y']], 'cose_key_invalid'],
    ['a point that is not on the curve', [], 'cose_key_invalid'],
  ])('refuses an EC2 key with %s', async (_label, overrides, code) => {
    await rejectsCode(importCoseKey(ec(overrides)), code);
  });

  it('refuses a COSE key that is not a map', async () => {
    await rejectsCode(importCoseKey([1, 2] as never), 'cose_key_invalid');
  });

  async function rsaParts(): Promise<{ n: Uint8Array; e: Uint8Array }> {
    const auth = await createSoftAuthenticator(-257);
    const map = decodeCbor(auth.coseKey) as Map<number, Uint8Array>;
    return { n: map.get(-1) as Uint8Array, e: map.get(-2) as Uint8Array };
  }

  const rsa = (n: Uint8Array, e: Uint8Array, alg = -257, kty = 3) =>
    new Map<number, unknown>([
      [1, kty],
      [3, alg],
      [-1, n],
      [-2, e],
    ]) as never;

  it('accepts leading zero bytes on the modulus and exponent', async () => {
    const { n, e } = await rsaParts();
    await expect(
      importCoseKey(rsa(concatBytes(bytes(0), n), concatBytes(bytes(0, 0), e))),
    ).resolves.toBeDefined();
  });

  it.each<[string, (n: Uint8Array, e: Uint8Array) => never]>([
    ['RS256 on an EC2 key type', (n, e) => rsa(n, e, -257, 2)],
    ['a 1024-bit modulus', (n, e) => rsa(n.subarray(0, 128), e)],
    ['a modulus over 4096 bits', (_n, e) => rsa(concatBytes(bytes(1), new Uint8Array(512)), e)],
    ['exponent 3', (n) => rsa(n, bytes(3))],
    ['exponent 65539', (n) => rsa(n, bytes(1, 0, 3))],
    ['an exponent that is text', (n) => rsa(n, 'AQAB' as never)],
  ])('refuses an RSA key with %s', async (_label, build) => {
    const { n, e } = await rsaParts();
    await rejectsCode(importCoseKey(build(n, e)), 'cose_key_invalid');
  });
});

describe('authenticator data', () => {
  const header = (flags: number, count = 0) => {
    const out = new Uint8Array(37);
    out[32] = flags;
    new DataView(out.buffer).setUint32(33, count);
    return out;
  };
  const attested = (id: Uint8Array, key: Uint8Array) => {
    const length = new Uint8Array(2);
    new DataView(length.buffer).setUint16(0, id.length);
    return concatBytes(new Uint8Array(16), length, id, key);
  };
  const key = encodeCbor(new Map([[1, 2]]));

  it('reads the flags, the counter, the credential and the extensions', () => {
    const data = parseAuthenticatorData(
      concatBytes(
        header(FLAGS.UP | FLAGS.UV | FLAGS.BE | FLAGS.BS | FLAGS.AT | FLAGS.ED, 0x01020304),
        attested(bytes(9, 9), key),
        encodeCbor(new Map([['ext', true]])),
      ),
    );
    expect(data).toMatchObject({
      userPresent: true,
      userVerified: true,
      backupEligible: true,
      backedUp: true,
      signCount: 0x01020304,
    });
    expect(data.attested?.credentialId).toEqual(bytes(9, 9));
    expect(data.attested?.publicKeyBytes).toEqual(key);
    expect(data.extensions?.get('ext')).toBe(true);
  });

  it.each<[string, () => Uint8Array, WebAuthnErrorCode]>([
    ['36 bytes', () => new Uint8Array(36), 'authenticator_data_malformed'],
    [
      'trailing bytes without ED',
      () => concatBytes(header(FLAGS.UP), bytes(0)),
      'authenticator_data_malformed',
    ],
    [
      'trailing bytes after the extensions',
      () => concatBytes(header(FLAGS.ED), encodeCbor(new Map()), bytes(0)),
      'authenticator_data_malformed',
    ],
    [
      'trailing bytes after the COSE key',
      () => concatBytes(header(FLAGS.AT), attested(bytes(1), key), bytes(0)),
      'authenticator_data_malformed',
    ],
    ['ED with no extensions', () => header(FLAGS.ED), 'authenticator_data_malformed'],
    [
      'extensions that are not a map',
      () => concatBytes(header(FLAGS.ED), encodeCbor([1])),
      'authenticator_data_malformed',
    ],
    [
      'AT with a truncated credential header',
      () => concatBytes(header(FLAGS.AT), new Uint8Array(17)),
      'authenticator_data_malformed',
    ],
    [
      'AT with a zero-length credential ID',
      () => concatBytes(header(FLAGS.AT), attested(new Uint8Array(0), key)),
      'authenticator_data_malformed',
    ],
    [
      'AT with a credential ID longer than the data',
      () => concatBytes(header(FLAGS.AT), new Uint8Array(16), bytes(0, 9), bytes(1)),
      'authenticator_data_malformed',
    ],
    [
      'AT with no COSE key',
      () => concatBytes(header(FLAGS.AT), attested(bytes(1), new Uint8Array(0))),
      'authenticator_data_malformed',
    ],
    [
      'a credential ID over 1023 bytes (webauthn:L3-7.1-s25)',
      () =>
        concatBytes(header(FLAGS.AT), attested(new Uint8Array(MAX_CREDENTIAL_ID_BYTES + 1), key)),
      'credential_id_too_long',
    ],
  ])('refuses %s', (_label, build, code) => {
    throwsCode(() => parseAuthenticatorData(build()), code);
  });

  it('accepts a credential ID of exactly 1023 bytes (webauthn:L3-7.1-s25)', () => {
    const data = parseAuthenticatorData(
      concatBytes(header(FLAGS.AT), attested(new Uint8Array(MAX_CREDENTIAL_ID_BYTES), key)),
    );
    expect(data.attested?.credentialId.length).toBe(MAX_CREDENTIAL_ID_BYTES);
  });
});

describe('client data', () => {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const good = { type: 'webauthn.get', challenge: 'abc', origin: 'https://app.test' };

  it('reads the members and allows unknown ones (webauthn:L3-7.1-s6)', () => {
    expect(parseClientData(encode({ ...good, other: 1 }))).toEqual({
      ...good,
      crossOrigin: undefined,
      topOrigin: undefined,
    });
  });

  it('strips a leading byte-order mark (webauthn:L3-7.1-s5, webauthn:L3-7.2-s8)', () => {
    const withBom = concatBytes(bytes(0xef, 0xbb, 0xbf), encode(good));
    expect(parseClientData(withBom).type).toBe('webauthn.get');
  });

  it.each<[string, () => Uint8Array]>([
    ['empty input', () => new Uint8Array(0)],
    ['input over the size cap', () => new Uint8Array(MAX_CLIENT_DATA_BYTES + 1).fill(0x20)],
    ['invalid UTF-8', () => bytes(0x7b, 0xff, 0x7d)],
    ['invalid JSON', () => new TextEncoder().encode('{type:')],
    ['a JSON array', () => encode([good])],
    ['JSON null', () => encode(null)],
    ['a numeric type', () => encode({ ...good, type: 1 })],
    ['a missing challenge', () => encode({ type: good.type, origin: good.origin })],
    ['a non-string origin', () => encode({ ...good, origin: ['x'] })],
    ['a non-boolean crossOrigin', () => encode({ ...good, crossOrigin: 'true' })],
    ['a non-string topOrigin', () => encode({ ...good, topOrigin: 1 })],
  ])('refuses %s', (_label, build) => {
    throwsCode(() => parseClientData(build()), 'client_data_malformed');
  });
});
