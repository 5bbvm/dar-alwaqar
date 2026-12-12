// The capture tool's logic, driven end to end by the software authenticator: the same bytes a
// browser would post, through the production verifier.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { fromBase64Url, fromHex, toBase64Url } from '../../src/platform/crypto/encoding.ts';
import { verifyAssertion, verifyRegistration } from '../../src/platform/webauthn/verify.ts';
import { encodeCbor } from '../../src/testing/cbor-encode.ts';
import {
  createSoftAuthenticator,
  type SoftAlgorithm,
  type SoftAuthenticator,
} from '../../src/testing/webauthn-authenticator.ts';
import type { VectorLabel, WebAuthnVector } from '../../src/testing/webauthn-vectors/types.ts';
import {
  CAPTURE_HOST,
  CAPTURE_ORIGIN,
  CAPTURE_RP_ID,
  type CaptureRequest,
  type CaptureResponse,
  type CaptureState,
  handleCaptureRequest,
  isVectorLabel,
  LABEL_PROFILES,
  MAX_BODY_BYTES,
  newCaptureState,
} from './webauthn-capture.ts';

const encoder = new TextEncoder();

function request(overrides: Partial<CaptureRequest> & { json?: unknown } = {}): CaptureRequest {
  const { json, ...rest } = overrides;
  return {
    method: 'POST',
    path: '/',
    host: CAPTURE_HOST,
    origin: CAPTURE_ORIGIN,
    contentType: 'application/json',
    body: encoder.encode(JSON.stringify(json ?? {})),
    ...rest,
  };
}

const post = (state: CaptureState, path: string, json: unknown): Promise<CaptureResponse> =>
  handleCaptureRequest(state, request({ path, json }));

const bodyOf = (response: CaptureResponse): Record<string, unknown> =>
  JSON.parse(response.body) as Record<string, unknown>;

interface Options {
  readonly challenge: string;
  readonly user: { readonly id: string; readonly name: string };
  readonly pubKeyCredParams: readonly { readonly alg: number }[];
  readonly attestation: string;
  readonly authenticatorSelection: { readonly userVerification: string };
  readonly hints: readonly string[];
}

async function options(state: CaptureState, label: VectorLabel): Promise<Options> {
  const response = await post(state, '/api/registration/options', { label });
  expect(response.status).toBe(200);
  return bodyOf(response) as unknown as Options;
}

async function registrationBody(
  authenticator: SoftAuthenticator,
  label: VectorLabel,
  challenge: string,
  extra: Parameters<SoftAuthenticator['register']>[0] extends infer O ? Partial<O> : never = {},
  transports: unknown = ['internal', 'hybrid'],
): Promise<Record<string, unknown>> {
  const made = await authenticator.register({
    challenge: fromBase64Url(challenge),
    origin: CAPTURE_ORIGIN,
    rpId: CAPTURE_RP_ID,
    ...extra,
  });
  return {
    label,
    rawId: toBase64Url(authenticator.credentialId),
    clientDataJSON: toBase64Url(made.clientDataJSON),
    attestationObject: toBase64Url(made.attestationObject),
    transports,
  };
}

async function registered(
  label: VectorLabel,
  alg: SoftAlgorithm = -7,
): Promise<{ state: CaptureState; authenticator: SoftAuthenticator; userId: Uint8Array }> {
  const state = newCaptureState({ kind: 'capture', label });
  const authenticator = await createSoftAuthenticator(alg);
  const offered = await options(state, label);
  const response = await post(
    state,
    '/api/registration',
    await registrationBody(authenticator, label, offered.challenge),
  );
  expect(response.status).toBe(200);
  return { state, authenticator, userId: fromBase64Url(offered.user.id) };
}

async function assertionBody(
  state: CaptureState,
  authenticator: SoftAuthenticator,
  userHandle: Uint8Array | null,
  extra: Partial<Parameters<SoftAuthenticator['assert']>[0]> = {},
): Promise<Record<string, unknown>> {
  const response = await post(state, '/api/assertion/options', {});
  expect(response.status).toBe(200);
  const { challenge } = bodyOf(response) as { challenge: string };
  const made = await authenticator.assert({
    challenge: fromBase64Url(challenge),
    origin: CAPTURE_ORIGIN,
    rpId: CAPTURE_RP_ID,
    signCount: 1,
    userHandle,
    ...extra,
  });
  return {
    rawId: toBase64Url(authenticator.credentialId),
    clientDataJSON: toBase64Url(made.clientDataJSON),
    authenticatorData: toBase64Url(made.authenticatorData),
    signature: toBase64Url(made.signature),
    userHandle: made.userHandle === null ? null : toBase64Url(made.userHandle),
  };
}

describe('the capture server: transport rules', () => {
  const state = newCaptureState({ kind: 'probe' });

  it('serves only requests addressed to localhost:8788 (DNS rebinding)', async () => {
    for (const host of [undefined, 'evil.example', '127.0.0.1:8788', 'localhost']) {
      const response = await handleCaptureRequest(state, request({ method: 'GET', host }));
      expect(response.status).toBe(421);
    }
  });

  it('serves the page and its script with a strict CSP and no caching', async () => {
    const page = await handleCaptureRequest(state, request({ method: 'GET', path: '/' }));
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain('<script src="/capture.js" defer></script>');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    const script = await handleCaptureRequest(
      state,
      request({ method: 'GET', path: '/capture.js' }),
    );
    expect(script.headers['content-type']).toContain('text/javascript');
    expect(script.body).toContain('navigator.credentials.create');
  });

  it('reports the mode and its labels', async () => {
    const probe = await handleCaptureRequest(state, request({ method: 'GET', path: '/api/mode' }));
    expect(bodyOf(probe)).toMatchObject({ mode: 'probe' });
    expect((bodyOf(probe)['labels'] as unknown[]).length).toBe(Object.keys(LABEL_PROFILES).length);
    const capture = await handleCaptureRequest(
      newCaptureState({ kind: 'capture', label: 'apple-icloud' }),
      request({ method: 'GET', path: '/api/mode' }),
    );
    expect(bodyOf(capture)).toEqual({
      mode: 'capture',
      labels: [{ label: 'apple-icloud', instruction: LABEL_PROFILES['apple-icloud'].instruction }],
    });
  });

  it.each<[string, Partial<CaptureRequest>, number]>([
    ['an unknown GET path', { method: 'GET', path: '/x' }, 404],
    ['an unknown POST path', { path: '/api/x' }, 404],
    ['another method', { method: 'PUT' }, 405],
    ['a foreign origin', { origin: 'https://evil.example' }, 403],
    ['no origin', { origin: undefined }, 403],
    ['a non-JSON body type', { contentType: 'text/plain' }, 415],
    ['no body type', { contentType: undefined }, 415],
    ['an oversized body', { body: new Uint8Array(MAX_BODY_BYTES + 1) }, 413],
    ['malformed JSON', { body: encoder.encode('{') }, 400],
    ['invalid UTF-8', { body: new Uint8Array([0xff]) }, 400],
    ['a JSON array', { body: encoder.encode('[]') }, 400],
    ['JSON null', { body: encoder.encode('null') }, 400],
  ])('refuses %s', async (_label, overrides, status) => {
    const response = await handleCaptureRequest(
      state,
      request({ path: '/api/registration/options', ...overrides }),
    );
    expect(response.status).toBe(status);
  });

  it('accepts a JSON type with parameters', async () => {
    const response = await handleCaptureRequest(
      newCaptureState({ kind: 'probe' }),
      request({
        path: '/api/registration/options',
        contentType: 'Application/JSON; charset=utf-8',
        json: { label: 'apple-icloud' },
      }),
    );
    expect(response.status).toBe(200);
  });
});

describe('registration options', () => {
  it.each(Object.keys(LABEL_PROFILES) as VectorLabel[])(
    'offers the profile of %s with UV required, attestation none and a synthetic user',
    async (label) => {
      const offered = await options(newCaptureState({ kind: 'probe' }), label);
      expect(offered.pubKeyCredParams.map((param) => param.alg)).toEqual(
        LABEL_PROFILES[label].algorithms,
      );
      expect(offered.attestation).toBe('none');
      expect(offered.authenticatorSelection.userVerification).toBe('required');
      expect(offered.user.name).toBe(`capture-${label}`);
      expect(fromBase64Url(offered.user.id)).toHaveLength(16);
      expect(fromBase64Url(offered.challenge)).toHaveLength(32);
      expect(offered.hints).toEqual(LABEL_PROFILES[label].hints);
    },
  );

  it('offers RS256 only for windows-hello-rs256 (plan B3)', () => {
    expect(LABEL_PROFILES['windows-hello-rs256'].algorithms).toEqual([-257]);
    expect(LABEL_PROFILES['windows-hello-es256'].algorithms).toEqual([-7, -257]);
  });

  it('refuses an unknown label, and another label than the run captures', async () => {
    const probe = newCaptureState({ kind: 'probe' });
    expect((await post(probe, '/api/registration/options', { label: 'other' })).status).toBe(400);
    expect((await post(probe, '/api/registration/options', {})).status).toBe(400);
    const capture = newCaptureState({ kind: 'capture', label: 'apple-icloud' });
    const response = await post(capture, '/api/registration/options', {
      label: 'google-gpm-android',
    });
    expect(response.status).toBe(400);
    expect(bodyOf(response)['error']).toBe('this run captures apple-icloud only');
  });

  it('recognises the labels', () => {
    expect(isVectorLabel('apple-icloud')).toBe(true);
    expect(isVectorLabel('other')).toBe(false);
    expect(isVectorLabel(1)).toBe(false);
  });
});

describe('probe mode', () => {
  it('verifies a registration, reports it and saves nothing', async () => {
    const state = newCaptureState({ kind: 'probe' });
    const authenticator = await createSoftAuthenticator(-7);
    const offered = await options(state, 'google-gpm-android');
    const response = await post(
      state,
      '/api/registration',
      await registrationBody(authenticator, 'google-gpm-android', offered.challenge, {}, [
        'usb',
        'carrier-pigeon',
        'hybrid',
        'usb',
        3,
      ]),
    );
    expect(response.status).toBe(200);
    expect(response.event).toEqual({
      kind: 'probe',
      report: {
        label: 'google-gpm-android',
        alg: -7,
        aaguid: '00000000000000000000000000000000',
        backupEligible: false,
        backedUp: false,
        transports: ['hybrid', 'usb'],
      },
    });
    expect(state.registered).toBeUndefined();
    expect(state.done).toBe(false);
    // The next provider can probe in the same run.
    await options(state, 'apple-icloud');
  });

  it('never opens an assertion', async () => {
    const state = newCaptureState({ kind: 'probe' });
    expect((await post(state, '/api/assertion/options', {})).status).toBe(409);
    expect((await post(state, '/api/assertion', {})).status).toBe(409);
  });

  it('records no transports when the client sent none', async () => {
    const state = newCaptureState({ kind: 'probe' });
    const authenticator = await createSoftAuthenticator(-7);
    const offered = await options(state, 'apple-icloud');
    const response = await post(
      state,
      '/api/registration',
      await registrationBody(authenticator, 'apple-icloud', offered.challenge, {}, 'internal'),
    );
    expect(response.event?.kind === 'probe' && response.event.report.transports).toEqual([]);
  });
});

describe('registration refusals', () => {
  async function attempt(
    label: VectorLabel,
    mutate: (body: Record<string, unknown>) => void = () => {},
    extra: Parameters<typeof registrationBody>[3] = {},
    alg: SoftAlgorithm = -7,
  ): Promise<{ response: CaptureResponse; state: CaptureState }> {
    const state = newCaptureState({ kind: 'capture', label });
    const authenticator = await createSoftAuthenticator(alg);
    const offered = await options(state, label);
    const body = await registrationBody(authenticator, label, offered.challenge, extra);
    mutate(body);
    return { response: await post(state, '/api/registration', body), state };
  }

  it('refuses an ES256 credential for windows-hello-rs256 (plan B3)', async () => {
    const { response } = await attempt('windows-hello-rs256', () => {}, {}, -7);
    expect(response.status).toBe(422);
    expect(bodyOf(response)['error']).toBe('algorithm_not_allowed');
  });

  it('accepts an RS256 credential for windows-hello-rs256', async () => {
    const { response } = await attempt('windows-hello-rs256', () => {}, {}, -257);
    expect(response.status).toBe(200);
  });

  it('refuses any attestation other than none, and a non-empty statement (plan B4)', async () => {
    const packed = await attempt('apple-icloud', () => {}, { fmt: 'packed' });
    expect(packed.response.status).toBe(422);
    expect(bodyOf(packed.response)['error']).toContain('not "none"');
    const statement = await attempt('apple-icloud', () => {}, {
      attStmt: new Map([['x5c', new Uint8Array(4)]]),
    });
    expect(bodyOf(statement.response)['error']).toContain('not empty');
  });

  it('refuses an attestation object that is not a CBOR map with a statement', async () => {
    const notCbor = await attempt('apple-icloud', (body) => {
      body['attestationObject'] = toBase64Url(new Uint8Array([0xff]));
    });
    expect(bodyOf(notCbor.response)['error']).toBe('attestation_malformed');
    const list = await attempt('apple-icloud', (body) => {
      body['attestationObject'] = toBase64Url(encodeCbor([1]));
    });
    expect(bodyOf(list.response)['error']).toContain('not "none"');
    const noStatement = await attempt('apple-icloud', (body) => {
      body['attestationObject'] = toBase64Url(encodeCbor(new Map([['fmt', 'none']])));
    });
    expect(bodyOf(noStatement.response)['error']).toContain('not "none"');
    const statementList = await attempt('apple-icloud', (body) => {
      body['attestationObject'] = toBase64Url(
        encodeCbor(
          new Map<string, string | number[]>([
            ['fmt', 'none'],
            ['attStmt', [1]],
          ]),
        ),
      );
    });
    expect(bodyOf(statementList.response)['error']).toContain('not empty');
  });

  it('refuses a rawId that is not the attested credential ID', async () => {
    const { response } = await attempt('apple-icloud', (body) => {
      body['rawId'] = toBase64Url(new Uint8Array(32));
    });
    expect(response.status).toBe(422);
    expect(bodyOf(response)['error']).toBe('rawId does not match the attested credential ID');
  });

  it('maps a verifier refusal to its code (a wrong origin)', async () => {
    const { response } = await attempt('apple-icloud', () => {}, {
      clientData: { origin: 'https://evil.example' },
    });
    expect(response.status).toBe(422);
    expect(bodyOf(response)['error']).toBe('origin_mismatch');
  });

  it.each<[string, (body: Record<string, unknown>) => void, string]>([
    ['a missing rawId', (body) => delete body['rawId'], 'rawId is missing or too long'],
    ['a numeric rawId', (body) => (body['rawId'] = 1), 'rawId is missing or too long'],
    ['a rawId that is not base64url', (body) => (body['rawId'] = 'a+b'), 'rawId is not base64url'],
    [
      'an oversized clientDataJSON',
      (body) => (body['clientDataJSON'] = 'A'.repeat(4000)),
      'clientDataJSON is missing or too long',
    ],
  ])('refuses %s', async (_label, mutate, error) => {
    const { response } = await attempt('apple-icloud', mutate);
    expect(response.status).toBe(400);
    expect(bodyOf(response)['error']).toBe(error);
  });

  it('uses each challenge once: a failed attempt needs new options', async () => {
    const { response, state } = await attempt('apple-icloud', (body) => {
      body['rawId'] = 'a+b';
    });
    expect(response.status).toBe(400);
    const again = await post(state, '/api/registration', { label: 'apple-icloud' });
    expect(again.status).toBe(409);
  });

  it('refuses a registration without options, or for another label than requested', async () => {
    const state = newCaptureState({ kind: 'probe' });
    expect((await post(state, '/api/registration', { label: 'apple-icloud' })).status).toBe(409);
    await options(state, 'apple-icloud');
    const other = await post(state, '/api/registration', { label: 'google-gpm-android' });
    expect(other.status).toBe(409);
  });

  it('replaces an unfinished registration: the old challenge stops working', async () => {
    const state = newCaptureState({ kind: 'probe' });
    const authenticator = await createSoftAuthenticator(-7);
    const first = await options(state, 'apple-icloud');
    await options(state, 'apple-icloud');
    const response = await post(
      state,
      '/api/registration',
      await registrationBody(authenticator, 'apple-icloud', first.challenge),
    );
    expect(bodyOf(response)['error']).toBe('challenge_mismatch');
  });

  it('registers once per capture run', async () => {
    const { state } = await registered('apple-icloud');
    const response = await post(state, '/api/registration/options', { label: 'apple-icloud' });
    expect(response.status).toBe(409);
  });
});

describe('capture mode', () => {
  const temp = mkdtempSync(join(tmpdir(), 'capture-'));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  /** Loads a rendered vector as the tests will, and checks it with the production verifier. */
  async function loadAndVerify(source: string, name: string): Promise<WebAuthnVector> {
    const file = join(temp, `${name}.ts`);
    writeFileSync(join(temp, 'types.ts'), 'export {};\n');
    writeFileSync(file, source);
    const { vector } = (await import(pathToFileURL(file).href)) as { vector: WebAuthnVector };
    const verified = await verifyRegistration({
      clientDataJSON: fromHex(vector.registration.clientDataJSON),
      attestationObject: fromHex(vector.registration.attestationObject),
      challenge: fromHex(vector.registration.challenge),
      origin: vector.origin,
      rpId: vector.rpId,
      allowedAlgorithms: vector.offeredAlgorithms as (-7 | -257)[],
    });
    await verifyAssertion({
      clientDataJSON: fromHex(vector.assertion.clientDataJSON),
      authenticatorData: fromHex(vector.assertion.authenticatorData),
      signature: fromHex(vector.assertion.signature),
      userHandle:
        vector.assertion.userHandle === null ? null : fromHex(vector.assertion.userHandle),
      expectedUserHandle: fromHex(vector.userId),
      credential: {
        publicKeyBytes: verified.publicKeyBytes,
        signCount: verified.signCount,
        backupEligible: verified.backupEligible,
      },
      challenge: fromHex(vector.assertion.challenge),
      origin: vector.origin,
      rpId: vector.rpId,
    });
    return vector;
  }

  it.each<[VectorLabel, SoftAlgorithm]>([
    ['apple-icloud', -7],
    ['windows-hello-rs256', -257],
  ])('captures %s: a verified vector that verifies again from its file', async (label, alg) => {
    const { state, authenticator, userId } = await registered(label, alg);
    const response = await post(
      state,
      '/api/assertion',
      await assertionBody(state, authenticator, userId),
    );
    expect(response.status).toBe(200);
    expect(bodyOf(response)).toEqual({ saved: label });
    expect(state.done).toBe(true);
    const event = response.event;
    if (event?.kind !== 'vector') throw new Error('expected a vector');
    expect(event.label).toBe(label);
    const vector = await loadAndVerify(event.source, label);
    expect(vector).toMatchObject({
      label,
      rpId: 'localhost',
      origin: 'http://localhost:8788',
      alg,
      transports: ['hybrid', 'internal'],
      offeredAlgorithms: LABEL_PROFILES[label].algorithms,
    });
    expect(Object.keys(vector).sort()).toEqual([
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
    ]);
    // A finished run serves no more ceremonies.
    expect((await post(state, '/api/assertion/options', {})).status).toBe(409);
  });

  it('captures an assertion without a user handle', async () => {
    const { state, authenticator } = await registered('google-gpm-android');
    const response = await post(
      state,
      '/api/assertion',
      await assertionBody(state, authenticator, null),
    );
    const event = response.event;
    if (event?.kind !== 'vector') throw new Error('expected a vector');
    expect((await loadAndVerify(event.source, 'no-handle')).assertion.userHandle).toBeNull();
  });

  it('offers the registered credential for the assertion', async () => {
    const { state, authenticator } = await registered('apple-icloud');
    const response = await post(state, '/api/assertion/options', {});
    expect(bodyOf(response)).toMatchObject({
      rpId: 'localhost',
      userVerification: 'required',
      allowCredentials: [
        {
          type: 'public-key',
          id: toBase64Url(authenticator.credentialId),
          transports: ['hybrid', 'internal'],
        },
      ],
    });
  });

  it('omits transports from the assertion options when none were reported', async () => {
    const state = newCaptureState({ kind: 'capture', label: 'apple-icloud' });
    const authenticator = await createSoftAuthenticator(-7);
    const offered = await options(state, 'apple-icloud');
    await post(
      state,
      '/api/registration',
      await registrationBody(authenticator, 'apple-icloud', offered.challenge, {}, []),
    );
    const response = await post(state, '/api/assertion/options', {});
    const [credential] = bodyOf(response)['allowCredentials'] as Record<string, unknown>[];
    expect(credential).not.toHaveProperty('transports');
  });

  it('refuses an assertion before its options, and an assertion by another credential', async () => {
    const { state, authenticator, userId } = await registered('apple-icloud');
    expect((await post(state, '/api/assertion', {})).status).toBe(409);
    const body = await assertionBody(state, authenticator, userId);
    body['rawId'] = toBase64Url(new Uint8Array(32));
    const response = await post(state, '/api/assertion', body);
    expect(response.status).toBe(422);
    expect(bodyOf(response)['error']).toBe('the assertion used another credential');
  });

  it('refuses a bad signature or a wrong user handle, and uses each challenge once', async () => {
    const { state, authenticator, userId } = await registered('apple-icloud');
    const forged = await assertionBody(state, authenticator, userId, {
      signOver: new Uint8Array(8),
    });
    expect(bodyOf(await post(state, '/api/assertion', forged))['error']).toBe('signature_invalid');
    // The challenge was consumed: replaying a good body for it fails.
    expect((await post(state, '/api/assertion', forged)).status).toBe(409);
    const wrongUser = await assertionBody(state, authenticator, new Uint8Array(16));
    expect(bodyOf(await post(state, '/api/assertion', wrongUser))['error']).toBe(
      'user_handle_mismatch',
    );
    expect(state.done).toBe(false);
  });

  it('refuses a malformed user handle', async () => {
    const { state, authenticator, userId } = await registered('apple-icloud');
    const body = await assertionBody(state, authenticator, userId);
    body['userHandle'] = 7;
    expect((await post(state, '/api/assertion', body)).status).toBe(400);
  });

  it('refuses every request once the vector is captured', async () => {
    const { state, authenticator, userId } = await registered('apple-icloud');
    await post(state, '/api/assertion', await assertionBody(state, authenticator, userId));
    const response = await post(state, '/api/registration/options', { label: 'apple-icloud' });
    expect(response.status).toBe(409);
    expect(bodyOf(response)['error']).toBe('this run is finished');
  });
});
