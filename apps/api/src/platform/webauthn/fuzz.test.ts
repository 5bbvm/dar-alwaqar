// Fuzz and property tests for the parsers and the verifier (D-091). Valid inputs from the software
// authenticator are mutated with a seeded generator (bit flips, truncation at every length, appended
// bytes, inflated length fields, inserted bytes, deep nesting, oversized input). Every refusal must be
// a `WebAuthnError`; an assertion must never verify once any byte has changed. Seeds are fixed, so a
// failure replays exactly; the seed and the case number are in the failure message.
import { describe, expect, it } from 'vitest';
import { concatBytes, type Encodable, encodeCbor } from '../../testing/cbor-encode.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';
import { parseAuthenticatorData } from './authenticator-data.ts';
import { CBOR_LIMITS, decodeCbor, decodeCborPrefix } from './cbor.ts';
import { parseClientData } from './client-data.ts';
import { importCoseKey } from './cose.ts';
import { derToP1363 } from './der.ts';
import { WebAuthnError } from './errors.ts';
import { verifyAssertion, verifyRegistration } from './verify.ts';

/** mulberry32: a small, fast, seedable PRNG (not for anything but tests). */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const int = (random: Random, below: number): number => Math.floor(random() * below);

/** One random mutation of `input`. The result always differs from the input. */
function mutate(random: Random, input: Uint8Array): Uint8Array {
  for (;;) {
    const out = mutateOnce(random, input);
    if (out.length !== input.length || out.some((byte, index) => byte !== input[index])) return out;
  }
}

function mutateOnce(random: Random, input: Uint8Array): Uint8Array {
  const position = input.length === 0 ? 0 : int(random, input.length);
  switch (int(random, 6)) {
    case 0: {
      const out = Uint8Array.from(input);
      out[position] = (out[position] ?? 0) ^ (1 << int(random, 8));
      return out;
    }
    case 1:
      return input.slice(0, position);
    case 2:
      return concatBytes(
        input,
        Uint8Array.from({ length: 1 + int(random, 8) }, () => int(random, 256)),
      );
    case 3: {
      // Inflate a byte that may be a CBOR head or a length field.
      const out = Uint8Array.from(input);
      out[position] = [0x1b, 0x5b, 0x7b, 0x9b, 0xbb, 0xff, 0x9f, 0xbf][int(random, 8)] ?? 0xff;
      return out;
    }
    case 4: {
      const inserted = Uint8Array.from({ length: 1 + int(random, 4) }, () => int(random, 256));
      return concatBytes(input.slice(0, position), inserted, input.slice(position));
    }
    default: {
      const out = Uint8Array.from(input);
      out[position] = int(random, 256);
      return out;
    }
  }
}

function onlyWebAuthnErrors(run: () => unknown, context: string): void {
  try {
    run();
  } catch (error) {
    if (!(error instanceof WebAuthnError)) {
      throw new Error(`${context}: threw ${String(error)}`);
    }
  }
}

async function onlyWebAuthnErrorsAsync(
  run: () => Promise<unknown>,
  context: string,
): Promise<'accepted' | 'rejected'> {
  try {
    await run();
    return 'accepted';
  } catch (error) {
    if (!(error instanceof WebAuthnError)) {
      throw new Error(`${context}: threw ${String(error)}`);
    }
    return 'rejected';
  }
}

/** The large suites take a few seconds each in workerd. */
const FUZZ_TIMEOUT_MS = 60_000;

const ORIGIN = 'https://app.test';
const RP_ID = 'app.test';
const USER = crypto.getRandomValues(new Uint8Array(16));
const CHALLENGE = crypto.getRandomValues(new Uint8Array(32));

describe.each([
  ['ES256', -7, 0x5eed0001],
  ['RS256', -257, 0x5eed0002],
] as const)('fuzzing with %s inputs', (_name, alg, seed) => {
  it(
    'every truncation of an attestation object, authenticator data and a COSE key is refused with a WebAuthnError',
    async () => {
      const auth = await createSoftAuthenticator(alg);
      const reg = await auth.register({
        challenge: CHALLENGE,
        origin: ORIGIN,
        rpId: RP_ID,
        extensions: new Map([['e', 1]]),
      });
      for (let length = 0; length < reg.attestationObject.length; length += 1) {
        const outcome = await onlyWebAuthnErrorsAsync(
          () =>
            verifyRegistration({
              ...reg,
              attestationObject: reg.attestationObject.slice(0, length),
              challenge: CHALLENGE,
              origin: ORIGIN,
              rpId: RP_ID,
            }),
          `attestation truncated to ${length}`,
        );
        expect(outcome, `attestation truncated to ${length}`).toBe('rejected');
      }
      for (let length = 0; length < reg.authData.length; length += 1) {
        expect(() => parseAuthenticatorData(reg.authData.slice(0, length))).toThrow(WebAuthnError);
      }
      for (let length = 0; length < auth.coseKey.length; length += 1) {
        onlyWebAuthnErrors(
          () => decodeCbor(auth.coseKey.slice(0, length)),
          `COSE truncated to ${length}`,
        );
      }
    },
    FUZZ_TIMEOUT_MS,
  );

  it(
    '10,000 mutations of each parser input never escape as anything but a WebAuthnError',
    async () => {
      const random = prng(seed);
      const auth = await createSoftAuthenticator(alg);
      const reg = await auth.register({ challenge: CHALLENGE, origin: ORIGIN, rpId: RP_ID });
      const assertion = await auth.assert({
        challenge: CHALLENGE,
        origin: ORIGIN,
        rpId: RP_ID,
        signCount: 1,
      });
      const targets: [string, Uint8Array, (input: Uint8Array) => unknown][] = [
        ['attestation CBOR', reg.attestationObject, (input) => decodeCbor(input)],
        [
          'authenticator data (registration)',
          reg.authData,
          (input) => parseAuthenticatorData(input),
        ],
        [
          'authenticator data (assertion)',
          assertion.authenticatorData,
          (input) => parseAuthenticatorData(input),
        ],
        ['client data', reg.clientDataJSON, (input) => parseClientData(input)],
        ['COSE key CBOR', auth.coseKey, (input) => decodeCborPrefix(input, 0)],
      ];
      if (alg === -7)
        targets.push(['DER signature', assertion.signature, (input) => derToP1363(input)]);
      for (const [name, valid, parse] of targets) {
        for (let index = 0; index < 10_000; index += 1) {
          const input = mutate(random, valid);
          onlyWebAuthnErrors(() => parse(input), `${name}, seed ${seed}, case ${index}`);
        }
      }
    },
    FUZZ_TIMEOUT_MS,
  );

  it(
    '2,000 mutations of a COSE key never import as anything but a WebAuthnError',
    async () => {
      const random = prng(seed + 1);
      const auth = await createSoftAuthenticator(alg);
      for (let index = 0; index < 2_000; index += 1) {
        const input = mutate(random, auth.coseKey);
        await onlyWebAuthnErrorsAsync(
          async () => importCoseKey(decodeCbor(input)),
          `COSE, seed ${seed + 1}, case ${index}`,
        );
      }
    },
    FUZZ_TIMEOUT_MS,
  );

  it(
    '3,000 mutations of an assertion (any part) are all refused, and only with a WebAuthnError',
    async () => {
      const random = prng(seed + 2);
      const auth = await createSoftAuthenticator(alg);
      const reg = await auth.register({ challenge: CHALLENGE, origin: ORIGIN, rpId: RP_ID });
      const registered = await verifyRegistration({
        ...reg,
        challenge: CHALLENGE,
        origin: ORIGIN,
        rpId: RP_ID,
      });
      const credential = {
        publicKeyBytes: registered.publicKeyBytes,
        signCount: 0,
        backupEligible: false,
      };
      const a = await auth.assert({
        challenge: CHALLENGE,
        origin: ORIGIN,
        rpId: RP_ID,
        signCount: 7,
      });
      for (let index = 0; index < 3_000; index += 1) {
        const part = int(random, 3);
        const input = {
          clientDataJSON: part === 0 ? mutate(random, a.clientDataJSON) : a.clientDataJSON,
          authenticatorData: part === 1 ? mutate(random, a.authenticatorData) : a.authenticatorData,
          signature: part === 2 ? mutate(random, a.signature) : a.signature,
        };
        const context = `assertion part ${part}, seed ${seed + 2}, case ${index}`;
        const outcome = await onlyWebAuthnErrorsAsync(
          () =>
            verifyAssertion({
              ...input,
              userHandle: null,
              expectedUserHandle: USER,
              credential,
              challenge: CHALLENGE,
              origin: ORIGIN,
              rpId: RP_ID,
            }),
          context,
        );
        expect(outcome, context).toBe('rejected');
      }
    },
    FUZZ_TIMEOUT_MS,
  );

  it(
    '3,000 mutations of a registration never escape as anything but a WebAuthnError',
    async () => {
      const random = prng(seed + 3);
      const auth = await createSoftAuthenticator(alg);
      const reg = await auth.register({ challenge: CHALLENGE, origin: ORIGIN, rpId: RP_ID });
      for (let index = 0; index < 3_000; index += 1) {
        const part = int(random, 2);
        await onlyWebAuthnErrorsAsync(
          () =>
            verifyRegistration({
              clientDataJSON: part === 0 ? mutate(random, reg.clientDataJSON) : reg.clientDataJSON,
              attestationObject:
                part === 1 ? mutate(random, reg.attestationObject) : reg.attestationObject,
              challenge: CHALLENGE,
              origin: ORIGIN,
              rpId: RP_ID,
            }),
          `registration part ${part}, seed ${seed + 3}, case ${index}`,
        );
      }
    },
    FUZZ_TIMEOUT_MS,
  );
});

describe('decoder bombs', () => {
  it.each<[string, Uint8Array]>([
    ['a 1 MB input', new Uint8Array(1024 * 1024)],
    ['nesting to depth 64', Uint8Array.from([...new Array(64).fill(0x81), 0x00])],
    ['a map claiming 2^32 entries', Uint8Array.from([0xba, 0xff, 0xff, 0xff, 0xff])],
    [
      'a byte string claiming 2^53 - 1 bytes',
      Uint8Array.from([0x5b, 0x00, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    ],
    [
      'an array claiming 2^53 - 1 items',
      Uint8Array.from([0x9b, 0x00, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    ],
    ['many tiny items', concatBytes(Uint8Array.from([0x99, 0x10, 0x00]), new Uint8Array(0x1000))],
  ])('refuses %s with a WebAuthnError', (_label, input) => {
    expect(() => decodeCbor(input)).toThrow(WebAuthnError);
  });
});

/** A random value from the subset the decoder accepts. */
function randomValue(random: Random, depth: number): Encodable {
  const kind = int(random, depth >= 3 ? 5 : 7);
  switch (kind) {
    case 0:
      return int(random, 2 ** 31) * (random() < 0.5 ? 1 : -1) - (random() < 0.5 ? 0 : 1);
    case 1:
      return Array.from({ length: int(random, 12) }, () =>
        String.fromCharCode(0x20 + int(random, 0x5e)),
      ).join('');
    case 2:
      return random() < 0.5;
    case 3:
      return Uint8Array.from({ length: int(random, 40) }, () => int(random, 256));
    case 4:
      return (
        [0, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 23, 24, 255, 256, 65535, 65536][
          int(random, 9)
        ] ?? 0
      );
    case 5:
      return Array.from({ length: int(random, 4) }, () => randomValue(random, depth + 1));
    default: {
      const map = new Map<number | string, Encodable>();
      const size = int(random, 4);
      while (map.size < size) {
        const key = random() < 0.5 ? int(random, 100) - 50 : `k${int(random, 100)}`;
        map.set(key, randomValue(random, depth + 1));
      }
      return map;
    }
  }
}

describe('properties of the decoder', () => {
  it(
    'decodes 5,000 random values of the accepted subset exactly, and refuses each with one trailing byte',
    () => {
      const random = prng(0x5eed0010);
      for (let index = 0; index < 5_000; index += 1) {
        const value = randomValue(random, 0);
        const encoded = encodeCbor(value);
        if (encoded.length > CBOR_LIMITS.maxBytes) continue;
        expect(decodeCbor(encoded), `case ${index}`).toEqual(value);
        expect(() => decodeCbor(concatBytes(encoded, Uint8Array.of(0))), `case ${index}`).toThrow(
          WebAuthnError,
        );
        expect(decodeCborPrefix(concatBytes(encoded, Uint8Array.of(0)), 0).end).toBe(
          encoded.length,
        );
      }
    },
    FUZZ_TIMEOUT_MS,
  );
});
