// The real-browser vectors (D-091, D-099, plan B1): each captured vector verifies through the
// production verifier with its own values, and mutations of its real bytes are refused. The last test
// is the T0.5b merge gate: it fails until the maintainer has captured the three required labels.
// A vector file is never executed: it is read as text, parsed, and must be byte for byte what the
// capture tool renders from the parsed values (D-099), so nothing else can hide in it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fromHex } from '../../src/platform/crypto/encoding.ts';
import { ALLOWED_ALGORITHMS, type CoseAlgorithm } from '../../src/platform/webauthn/cose.ts';
import { WebAuthnError } from '../../src/platform/webauthn/errors.ts';
import { verifyAssertion, verifyRegistration } from '../../src/platform/webauthn/verify.ts';
import {
  VECTOR_LABELS,
  VECTOR_TRANSPORTS,
  type VectorLabel,
  type WebAuthnVector,
} from '../../src/testing/webauthn-vectors/types.ts';
import { renderVector } from './webauthn-capture.ts';

const FOLDER = new URL('../../src/testing/webauthn-vectors/', import.meta.url);
const REQUIRED: readonly VectorLabel[] = [
  'apple-icloud',
  'google-gpm-android',
  'windows-hello-rs256',
];

const fileOf = (label: VectorLabel): URL => new URL(`${label}.ts`, FOLDER);
const present = VECTOR_LABELS.filter((label) => existsSync(fileURLToPath(fileOf(label))));

/** The object literal of a rendered vector file, as JSON: quoted keys, double quotes, no trailing commas. */
function parseVectorSource(source: string): unknown {
  const start = source.indexOf('export const vector: WebAuthnVector = {');
  if (start < 0 || !source.endsWith('};\n')) throw new Error('not a rendered vector file');
  const literal = source
    .slice(source.indexOf('{', start), -2)
    .replace(/^(\s*)([A-Za-z]+):/gm, '$1"$2":')
    .replaceAll("'", '"')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(literal);
}

function load(label: VectorLabel): WebAuthnVector {
  const source = readFileSync(fileOf(label), 'utf8');
  const vector = parseVectorSource(source) as WebAuthnVector;
  // The round trip: the file is exactly what the capture tool writes for these values.
  expect(renderVector(vector)).toBe(source);
  return vector;
}

const HEX = /^(?:[0-9a-f]{2})+$/;
const TOP_KEYS = [
  'alg',
  'assertion',
  'credentialId',
  'label',
  'offeredAlgorithms',
  'origin',
  'registration',
  'rpId',
  'transports',
  'userId',
];

/** The strict allowlist shape: nothing but the listed members, every byte field lowercase hex. */
function expectShape(vector: WebAuthnVector, label: VectorLabel): void {
  expect(Object.keys(vector).sort()).toEqual(TOP_KEYS);
  expect(Object.keys(vector.registration).sort()).toEqual([
    'attestationObject',
    'challenge',
    'clientDataJSON',
  ]);
  expect(Object.keys(vector.assertion).sort()).toEqual([
    'authenticatorData',
    'challenge',
    'clientDataJSON',
    'signature',
    'userHandle',
  ]);
  expect(vector.label).toBe(label);
  expect(vector.rpId).toBe('localhost');
  expect(vector.origin).toMatch(/^http:\/\/localhost:\d+$/);
  for (const value of [
    vector.credentialId,
    vector.userId,
    ...Object.values(vector.registration),
    vector.assertion.challenge,
    vector.assertion.clientDataJSON,
    vector.assertion.authenticatorData,
    vector.assertion.signature,
  ]) {
    expect(value).toMatch(HEX);
  }
  if (vector.assertion.userHandle !== null) expect(vector.assertion.userHandle).toMatch(HEX);
  expect(fromHex(vector.userId)).toHaveLength(16);
  // The vector proves the production policy, not only itself: what it offered and used is allowed.
  expect(vector.offeredAlgorithms.length).toBeGreaterThan(0);
  for (const alg of [...vector.offeredAlgorithms, vector.alg]) {
    expect(ALLOWED_ALGORITHMS as readonly number[]).toContain(alg);
  }
  for (const transport of vector.transports) {
    expect(VECTOR_TRANSPORTS as readonly string[]).toContain(transport);
  }
}

const flipLastBit = (bytes: Uint8Array): Uint8Array => {
  const copy = Uint8Array.from(bytes);
  copy[copy.length - 1] = (copy[copy.length - 1] ?? 0) ^ 1;
  return copy;
};

const registrationInputOf = (vector: WebAuthnVector) => ({
  clientDataJSON: fromHex(vector.registration.clientDataJSON),
  attestationObject: fromHex(vector.registration.attestationObject),
  challenge: fromHex(vector.registration.challenge),
  origin: vector.origin,
  rpId: vector.rpId,
  allowedAlgorithms: vector.offeredAlgorithms as readonly CoseAlgorithm[],
});

/** Registration and assertion with the vector's own values (the assertion input is returned too). */
async function verifyBoth(vector: WebAuthnVector) {
  const { origin, rpId } = vector;
  const registered = await verifyRegistration(registrationInputOf(vector));
  const assertionInput = {
    clientDataJSON: fromHex(vector.assertion.clientDataJSON),
    authenticatorData: fromHex(vector.assertion.authenticatorData),
    signature: fromHex(vector.assertion.signature),
    userHandle: vector.assertion.userHandle === null ? null : fromHex(vector.assertion.userHandle),
    expectedUserHandle: fromHex(vector.userId),
    challenge: fromHex(vector.assertion.challenge),
    origin,
    rpId,
    credential: {
      publicKeyBytes: registered.publicKeyBytes,
      signCount: registered.signCount,
      backupEligible: registered.backupEligible,
    },
  };
  return { registered, assertionInput, asserted: await verifyAssertion(assertionInput) };
}

describe('the real-browser WebAuthn vectors (D-091, D-099)', () => {
  it('holds only types.ts and files named for a known label', () => {
    const files = readdirSync(fileURLToPath(FOLDER)).filter((name) => name !== 'types.ts');
    const known = new Set(VECTOR_LABELS.map((label) => `${label}.ts`));
    expect(files.filter((name) => !known.has(name))).toEqual([]);
  });

  describe.each(present.map((label) => [label]))('%s', (label) => {
    it('has the strict allowlist shape and is exactly what the capture tool renders', () => {
      expectShape(load(label), label);
    });

    it('verifies registration and assertion with its own values', async () => {
      const vector = load(label);
      const { registered } = await verifyBoth(vector);
      expect(registered.alg).toBe(vector.alg);
      expect(vector.offeredAlgorithms).toContain(vector.alg);
      expect(registered.credentialId).toEqual(fromHex(vector.credentialId));
    });

    it('registration refuses a wrong origin, a wrong RP ID (rpIdHash) and a changed challenge, each for that reason', async () => {
      const vector = load(label);
      const input = registrationInputOf(vector);
      for (const [mutation, code] of [
        [{ origin: 'http://localhost:1' }, 'origin_mismatch'],
        [{ rpId: 'example.test' }, 'rp_id_mismatch'],
        [{ challenge: flipLastBit(input.challenge) }, 'challenge_mismatch'],
      ] as const) {
        await expect(verifyRegistration({ ...input, ...mutation })).rejects.toMatchObject({ code });
      }
    });

    it('assertion refuses a wrong origin, a wrong RP ID (rpIdHash), a changed challenge and a flipped signature bit, each for that reason', async () => {
      const { assertionInput } = await verifyBoth(load(label));
      for (const [mutation, code] of [
        [{ origin: 'http://localhost:1' }, 'origin_mismatch'],
        [{ rpId: 'example.test' }, 'rp_id_mismatch'],
        [{ challenge: flipLastBit(assertionInput.challenge) }, 'challenge_mismatch'],
        [{ signature: flipLastBit(assertionInput.signature) }, 'signature_invalid'],
      ] as const) {
        const refused = verifyAssertion({ ...assertionInput, ...mutation });
        await expect(refused).rejects.toBeInstanceOf(WebAuthnError);
        await expect(refused).rejects.toMatchObject({ code });
      }
    });
  });

  it('windows-hello-rs256, when present, is RS256 offered alone', () => {
    if (!present.includes('windows-hello-rs256')) return;
    const vector = load('windows-hello-rs256');
    expect(vector.alg).toBe(-257);
    expect(vector.offeredAlgorithms).toEqual([-257]);
  });

  it('has the three vectors the T0.5b merge requires (gate, plan B1)', () => {
    expect(REQUIRED.filter((label) => !present.includes(label))).toEqual([]);
  });
});
