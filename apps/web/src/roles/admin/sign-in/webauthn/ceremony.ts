// The browser's passkey ceremonies (T0.7b): create and get, with the browser's errors mapped to the
// few outcomes the screens design for. The options go to the browser exactly as the codec built
// them from the server's (checklist L3-7.1-s2, L3-7.2-s2); this file never changes them.

import type {
  PasskeyAssertionJson,
  PasskeyCreationOptionsJson,
  PasskeyRegistrationJson,
  PasskeyRequestOptionsJson,
} from '../../../../platform/api/client.ts';
import {
  type AssertedCredential,
  assertionJson,
  type CreatedCredential,
  creationOptions,
  registrationJson,
  requestOptions,
} from './codec.ts';

/**
 * `cancelled`: dismissed or timed out. `exists`: this authenticator already holds a credential
 * from the exclude list. `unsupported`: the browser cannot do it. `failed`: anything else.
 */
export type CeremonyFailure = 'cancelled' | 'exists' | 'unsupported' | 'failed';
export type CeremonyResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: CeremonyFailure };

/** The part of `navigator.credentials` the ceremonies use. */
export interface CredentialsApi {
  readonly create: (options: CredentialCreationOptions) => Promise<unknown>;
  readonly get: (options: CredentialRequestOptions) => Promise<unknown>;
}

/** Whether this browser can run passkey ceremonies at all. */
export function passkeysSupported(scope: {
  readonly PublicKeyCredential?: unknown;
  readonly navigator?: { readonly credentials?: unknown };
}): boolean {
  return (
    typeof scope.PublicKeyCredential === 'function' &&
    typeof scope.navigator?.credentials === 'object' &&
    scope.navigator.credentials !== null
  );
}

/** Maps a thrown error to an outcome by its DOMException name. */
export function failureOf(error: unknown): CeremonyFailure {
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'AbortError':
      return 'cancelled';
    case 'InvalidStateError':
      return 'exists';
    case 'NotSupportedError':
      return 'unsupported';
    default:
      return 'failed';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isCredential = (value: unknown): boolean =>
  isRecord(value) &&
  value['type'] === 'public-key' &&
  typeof value['id'] === 'string' &&
  value['rawId'] instanceof ArrayBuffer &&
  isRecord(value['response']);

async function run<T>(
  start: () => Promise<unknown>,
  encode: (credential: never) => T,
): Promise<CeremonyResult<T>> {
  let credential: unknown;
  try {
    credential = await start();
  } catch (error) {
    return { ok: false, reason: failureOf(error) };
  }
  if (!isCredential(credential)) return { ok: false, reason: 'failed' };
  try {
    return { ok: true, value: encode(credential as never) };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** A ceremony can be aborted when its screen goes away (the step ended): the browser closes its sheet. */
const withSignal = (signal: AbortSignal | undefined): { signal?: AbortSignal } =>
  signal === undefined ? {} : { signal };

// webauthn:L3-7.1-s2 (navigator.credentials.create() with the server's options exactly as sent)
/** Registers a passkey with the server's options. */
export function createPasskey(
  credentials: CredentialsApi,
  options: PasskeyCreationOptionsJson,
  signal?: AbortSignal,
): Promise<CeremonyResult<PasskeyRegistrationJson>> {
  return run(
    () => credentials.create({ publicKey: creationOptions(options), ...withSignal(signal) }),
    (credential: CreatedCredential) => registrationJson(credential),
  );
}

// webauthn:L3-7.2-s2 (navigator.credentials.get() with the server's options exactly as sent)
/** Signs in with a passkey, with the server's options. */
export function getPasskey(
  credentials: CredentialsApi,
  options: PasskeyRequestOptionsJson,
  signal?: AbortSignal,
): Promise<CeremonyResult<PasskeyAssertionJson>> {
  return run(
    () => credentials.get({ publicKey: requestOptions(options), ...withSignal(signal) }),
    (credential: AssertedCredential) => assertionJson(credential),
  );
}
