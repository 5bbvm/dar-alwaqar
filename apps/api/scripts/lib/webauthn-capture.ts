// The logic of the WebAuthn vector capture tool (D-091, plan §6, B3, B4, S16). The entry script only
// wires `node:http` to `handleCaptureRequest`; everything that decides anything lives here, tested.
//
// Two modes:
// - probe: one throwaway registration per provider, to learn which ones accept RP ID `localhost`.
//   It verifies each registration and reports it; it writes nothing.
// - capture: one label per run. A registration then an assertion, both verified with the production
//   verifier, then the vector's source text, which the entry script writes once and never overwrites.
//
// Bounding personal data (plan B4): attestation must be `none` with an empty statement, the vector is
// a strict allowlist, and the user name is synthetic.
import { timingSafeEqual } from '../../src/platform/crypto/compare.ts';
import { fromBase64Url, toBase64Url, toHex } from '../../src/platform/crypto/encoding.ts';
import { decodeCbor, isCborMap } from '../../src/platform/webauthn/cbor.ts';
import { COSE_ALG, type CoseAlgorithm } from '../../src/platform/webauthn/cose.ts';
import { WebAuthnError } from '../../src/platform/webauthn/errors.ts';
import {
  type VerifiedRegistration,
  verifyAssertion,
  verifyRegistration,
} from '../../src/platform/webauthn/verify.ts';
import {
  VECTOR_LABELS,
  VECTOR_TRANSPORTS,
  type VectorLabel,
  type VectorTransport,
  type WebAuthnVector,
} from '../../src/testing/webauthn-vectors/types.ts';

export const CAPTURE_PORT = 8788;
/** `http://localhost` is a secure context, so WebAuthn runs without a certificate. */
export const CAPTURE_HOST = `localhost:${CAPTURE_PORT}`;
export const CAPTURE_ORIGIN = `http://${CAPTURE_HOST}`;
export const CAPTURE_RP_ID = 'localhost';
/** The loopback addresses the server binds; never a routable interface (plan §7, S18). */
export const CAPTURE_BIND_ADDRESSES = ['127.0.0.1', '::1'] as const;
/** The largest request body read, as for the API (64 KB). */
export const MAX_BODY_BYTES = 65_536;
const CEREMONY_TIMEOUT_MS = 300_000;

interface LabelProfile {
  /** `pubKeyCredParams`; the verifier refuses any algorithm not offered (plan B3). */
  readonly algorithms: readonly CoseAlgorithm[];
  /** WebAuthn L3 `hints`: steer the browser to the phone (hybrid) or to this device. */
  readonly hints: readonly ('client-device' | 'hybrid')[];
  readonly instruction: string;
}

const PRODUCTION_ALGORITHMS: readonly CoseAlgorithm[] = [COSE_ALG.ES256, COSE_ALG.RS256];

export const LABEL_PROFILES: Readonly<Record<VectorLabel, LabelProfile>> = {
  'apple-icloud': {
    algorithms: PRODUCTION_ALGORITHMS,
    hints: ['hybrid'],
    instruction: 'Choose "use a phone or tablet" and scan the QR code with the iPhone.',
  },
  'google-gpm-android': {
    algorithms: PRODUCTION_ALGORITHMS,
    hints: ['hybrid'],
    instruction: 'Choose "use a phone or tablet" and scan the QR code with the Android phone.',
  },
  'windows-hello-rs256': {
    algorithms: [COSE_ALG.RS256],
    hints: ['client-device'],
    instruction: 'Choose Windows Hello on this PC (RS256 only is offered).',
  },
  'windows-hello-es256': {
    algorithms: PRODUCTION_ALGORITHMS,
    hints: ['client-device'],
    instruction: 'Choose Windows Hello on this PC (the production options).',
  },
};

export const isVectorLabel = (value: unknown): value is VectorLabel =>
  typeof value === 'string' && (VECTOR_LABELS as readonly string[]).includes(value);

/** A request the client got wrong; its message is safe to show and print. */
export class CaptureError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'CaptureError';
    this.status = status;
  }
}

export type CaptureMode =
  | { readonly kind: 'probe' }
  | { readonly kind: 'capture'; label: VectorLabel };

export interface ProbeReport {
  readonly label: VectorLabel;
  readonly alg: CoseAlgorithm;
  readonly aaguid: string;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
  readonly transports: readonly VectorTransport[];
}

/** What a handled request asks the entry script to do besides answering. */
export type CaptureEvent =
  | { readonly kind: 'probe'; readonly report: ProbeReport }
  | { readonly kind: 'vector'; readonly label: VectorLabel; readonly source: string };

export interface CaptureRequest {
  readonly method: string;
  readonly path: string;
  readonly host: string | undefined;
  readonly origin: string | undefined;
  readonly contentType: string | undefined;
  readonly body: Uint8Array;
}

export interface CaptureResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly event?: CaptureEvent;
}

interface PendingRegistration {
  readonly label: VectorLabel;
  readonly challenge: Uint8Array;
  readonly userId: Uint8Array;
}

interface Registered {
  readonly label: VectorLabel;
  readonly userId: Uint8Array;
  readonly registrationChallenge: Uint8Array;
  readonly clientDataJSON: Uint8Array;
  readonly attestationObject: Uint8Array;
  readonly transports: readonly VectorTransport[];
  readonly verified: VerifiedRegistration;
  /** Set while an assertion ceremony is open. */
  readonly assertionChallenge?: Uint8Array;
}

/** The per-run state: at most one open ceremony, every challenge single use. */
export interface CaptureState {
  readonly mode: CaptureMode;
  pending?: PendingRegistration | undefined;
  registered?: Registered | undefined;
  done: boolean;
}

export const newCaptureState = (mode: CaptureMode): CaptureState => ({ mode, done: false });

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'cross-origin-opener-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

const respond = (
  status: number,
  contentType: string,
  body: string,
  event?: CaptureEvent,
): CaptureResponse => ({
  status,
  headers: { ...SECURITY_HEADERS, 'content-type': contentType },
  body,
  ...(event === undefined ? {} : { event }),
});

const json = (status: number, value: unknown, event?: CaptureEvent): CaptureResponse =>
  respond(status, 'application/json; charset=utf-8', JSON.stringify(value), event);

const randomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(length));

/** Reads one base64url member of a JSON body, capped, or refuses the request. */
function bytesField(body: Record<string, unknown>, name: string, maxBytes = 16_384): Uint8Array {
  const value = body[name];
  if (typeof value !== 'string' || value.length > Math.ceil((maxBytes * 4) / 3)) {
    throw new CaptureError(400, `${name} is missing or too long`);
  }
  try {
    return fromBase64Url(value);
  } catch {
    throw new CaptureError(400, `${name} is not base64url`);
  }
}

function parseBody(request: CaptureRequest): Record<string, unknown> {
  if (request.contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new CaptureError(415, 'expected application/json');
  }
  if (request.body.length > MAX_BODY_BYTES) throw new CaptureError(413, 'body too large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(request.body));
  } catch {
    throw new CaptureError(400, 'malformed JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CaptureError(400, 'expected a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function labelFor(state: CaptureState, body: Record<string, unknown>): VectorLabel {
  const label = body['label'];
  if (!isVectorLabel(label)) throw new CaptureError(400, 'unknown label');
  if (state.mode.kind === 'capture' && label !== state.mode.label) {
    throw new CaptureError(400, `this run captures ${state.mode.label} only`);
  }
  return label;
}

/** Keeps the transports the client reported that are in the allowlist; drops the rest. */
function transportsOf(body: Record<string, unknown>): VectorTransport[] {
  const value = body['transports'];
  if (!Array.isArray(value)) return [];
  const known = new Set<string>(VECTOR_TRANSPORTS);
  return [...new Set(value.filter((item): item is VectorTransport => known.has(item)))].sort();
}

function registrationOptions(state: CaptureState, body: Record<string, unknown>): CaptureResponse {
  const label = labelFor(state, body);
  if (state.registered !== undefined) throw new CaptureError(409, 'already registered this run');
  const profile = LABEL_PROFILES[label];
  const challenge = randomBytes(32);
  const userId = randomBytes(16);
  // A new request replaces an unfinished one: its challenge can never be used again.
  state.pending = { label, challenge, userId };
  return json(200, {
    rp: { id: CAPTURE_RP_ID, name: 'Vector capture' },
    user: { id: toBase64Url(userId), name: `capture-${label}`, displayName: 'Vector capture' },
    challenge: toBase64Url(challenge),
    pubKeyCredParams: profile.algorithms.map((alg) => ({ type: 'public-key', alg })),
    timeout: CEREMONY_TIMEOUT_MS,
    excludeCredentials: [],
    authenticatorSelection: {
      residentKey: 'discouraged',
      requireResidentKey: false,
      userVerification: 'required',
    },
    attestation: 'none',
    hints: profile.hints,
    instruction: profile.instruction,
  });
}

/** Attestation must be `none` with an empty statement, so no device certificate is ever kept. */
function assertNoneAttestation(attestationObject: Uint8Array): void {
  let decoded: ReturnType<typeof decodeCbor>;
  try {
    decoded = decodeCbor(attestationObject);
  } catch {
    throw new CaptureError(422, 'attestation_malformed');
  }
  const attStmt = isCborMap(decoded) ? decoded.get('attStmt') : undefined;
  if (!isCborMap(decoded) || decoded.get('fmt') !== 'none' || attStmt === undefined) {
    throw new CaptureError(422, 'attestation is not "none": discarded, run again');
  }
  if (!isCborMap(attStmt) || attStmt.size !== 0) {
    throw new CaptureError(422, 'attestation statement is not empty: discarded, run again');
  }
}

async function registration(
  state: CaptureState,
  body: Record<string, unknown>,
): Promise<CaptureResponse> {
  const label = labelFor(state, body);
  const pending = state.pending;
  if (pending === undefined || pending.label !== label) {
    throw new CaptureError(409, 'no registration in progress for this label');
  }
  state.pending = undefined; // single use, whatever the outcome
  const rawId = bytesField(body, 'rawId', 1023);
  const clientDataJSON = bytesField(body, 'clientDataJSON', 2048);
  const attestationObject = bytesField(body, 'attestationObject');
  assertNoneAttestation(attestationObject);
  const profile = LABEL_PROFILES[label];
  const verified = await verifyRegistration({
    clientDataJSON,
    attestationObject,
    challenge: pending.challenge,
    origin: CAPTURE_ORIGIN,
    rpId: CAPTURE_RP_ID,
    allowedAlgorithms: profile.algorithms,
  });
  if (!timingSafeEqual(rawId, verified.credentialId)) {
    throw new CaptureError(422, 'rawId does not match the attested credential ID');
  }
  const transports = transportsOf(body);
  const report: ProbeReport = {
    label,
    alg: verified.alg,
    aaguid: toHex(verified.aaguid),
    backupEligible: verified.backupEligible,
    backedUp: verified.backedUp,
    transports,
  };
  if (state.mode.kind === 'probe') return json(200, { report }, { kind: 'probe', report });
  state.registered = {
    label,
    userId: pending.userId,
    registrationChallenge: pending.challenge,
    clientDataJSON,
    attestationObject,
    transports,
    verified,
  };
  return json(200, { report });
}

function assertionOptions(state: CaptureState): CaptureResponse {
  const registered = state.registered;
  if (state.mode.kind !== 'capture' || registered === undefined) {
    throw new CaptureError(409, 'register first');
  }
  const challenge = randomBytes(32);
  state.registered = { ...registered, assertionChallenge: challenge };
  return json(200, {
    challenge: toBase64Url(challenge),
    rpId: CAPTURE_RP_ID,
    timeout: CEREMONY_TIMEOUT_MS,
    userVerification: 'required',
    allowCredentials: [
      {
        type: 'public-key',
        id: toBase64Url(registered.verified.credentialId),
        ...(registered.transports.length > 0 ? { transports: registered.transports } : {}),
      },
    ],
    hints: LABEL_PROFILES[registered.label].hints,
  });
}

async function assertion(
  state: CaptureState,
  body: Record<string, unknown>,
): Promise<CaptureResponse> {
  const registered = state.registered;
  const challenge = registered?.assertionChallenge;
  if (state.mode.kind !== 'capture' || registered === undefined || challenge === undefined) {
    throw new CaptureError(409, 'no assertion in progress');
  }
  const { assertionChallenge: _used, ...rest } = registered;
  state.registered = rest; // single use, whatever the outcome
  const rawId = bytesField(body, 'rawId', 1023);
  if (!timingSafeEqual(rawId, registered.verified.credentialId)) {
    throw new CaptureError(422, 'the assertion used another credential');
  }
  const clientDataJSON = bytesField(body, 'clientDataJSON', 2048);
  const authenticatorData = bytesField(body, 'authenticatorData');
  const signature = bytesField(body, 'signature', 1024);
  const userHandle = body['userHandle'] === null ? null : bytesField(body, 'userHandle', 64);
  await verifyAssertion({
    clientDataJSON,
    authenticatorData,
    signature,
    userHandle,
    expectedUserHandle: registered.userId,
    credential: {
      publicKeyBytes: registered.verified.publicKeyBytes,
      signCount: registered.verified.signCount,
      backupEligible: registered.verified.backupEligible,
    },
    challenge,
    origin: CAPTURE_ORIGIN,
    rpId: CAPTURE_RP_ID,
  });
  const vector: WebAuthnVector = {
    label: registered.label,
    rpId: CAPTURE_RP_ID,
    origin: CAPTURE_ORIGIN,
    offeredAlgorithms: LABEL_PROFILES[registered.label].algorithms,
    alg: registered.verified.alg,
    credentialId: toHex(registered.verified.credentialId),
    userId: toHex(registered.userId),
    transports: registered.transports,
    registration: {
      challenge: toHex(registered.registrationChallenge),
      clientDataJSON: toHex(registered.clientDataJSON),
      attestationObject: toHex(registered.attestationObject),
    },
    assertion: {
      challenge: toHex(challenge),
      clientDataJSON: toHex(clientDataJSON),
      authenticatorData: toHex(authenticatorData),
      signature: toHex(signature),
      userHandle: userHandle === null ? null : toHex(userHandle),
    },
  };
  state.done = true;
  return json(
    200,
    { saved: registered.label },
    { kind: 'vector', label: registered.label, source: renderVector(vector) },
  );
}

/** Biome's line width: a property stays on one line when it fits, else breaks after the colon. */
const LINE_WIDTH = 100;

function property(depth: number, name: string, value: string): string {
  const indent = '  '.repeat(depth);
  const line = `${indent}${name}: ${value},`;
  return line.length <= LINE_WIDTH ? line : `${indent}${name}:\n${indent}  ${value},`;
}

/** The source text of a vector file, formatted as Biome formats it. */
export function renderVector(vector: WebAuthnVector): string {
  const quote = (value: string | null): string => (value === null ? 'null' : `'${value}'`);
  const list = (values: readonly (number | string)[]): string =>
    `[${values.map((value) => (typeof value === 'number' ? String(value) : quote(value))).join(', ')}]`;
  const { registration: reg, assertion: asr } = vector;
  return [
    '// Captured with `pnpm --filter @dar-alwaqar/api capture:webauthn` (D-091). Public test data:',
    '// a test passkey created for RP ID localhost, deleted from the device afterwards. Do not edit.',
    "import type { WebAuthnVector } from './types.ts';",
    '',
    'export const vector: WebAuthnVector = {',
    property(1, 'label', quote(vector.label)),
    property(1, 'rpId', quote(vector.rpId)),
    property(1, 'origin', quote(vector.origin)),
    property(1, 'offeredAlgorithms', list(vector.offeredAlgorithms)),
    property(1, 'alg', String(vector.alg)),
    property(1, 'credentialId', quote(vector.credentialId)),
    property(1, 'userId', quote(vector.userId)),
    property(1, 'transports', list(vector.transports)),
    '  registration: {',
    property(2, 'challenge', quote(reg.challenge)),
    property(2, 'clientDataJSON', quote(reg.clientDataJSON)),
    property(2, 'attestationObject', quote(reg.attestationObject)),
    '  },',
    '  assertion: {',
    property(2, 'challenge', quote(asr.challenge)),
    property(2, 'clientDataJSON', quote(asr.clientDataJSON)),
    property(2, 'authenticatorData', quote(asr.authenticatorData)),
    property(2, 'signature', quote(asr.signature)),
    property(2, 'userHandle', quote(asr.userHandle)),
    '  },',
    '};',
    '',
  ].join('\n');
}

/** Routes one request. Never throws for a client error: those become 4xx answers. */
export async function handleCaptureRequest(
  state: CaptureState,
  request: CaptureRequest,
): Promise<CaptureResponse> {
  // DNS rebinding: only requests addressed to localhost:8788 are served.
  if (request.host !== CAPTURE_HOST) return json(421, { error: 'wrong host' });
  if (request.method === 'GET') {
    if (request.path === '/') return respond(200, 'text/html; charset=utf-8', CAPTURE_PAGE);
    if (request.path === '/capture.js') {
      return respond(200, 'text/javascript; charset=utf-8', CAPTURE_SCRIPT);
    }
    if (request.path === '/api/mode') {
      const labels = state.mode.kind === 'probe' ? VECTOR_LABELS : [state.mode.label];
      return json(200, {
        mode: state.mode.kind,
        labels: labels.map((label) => ({ label, instruction: LABEL_PROFILES[label].instruction })),
      });
    }
    return json(404, { error: 'not found' });
  }
  if (request.method !== 'POST') return json(405, { error: 'method not allowed' });
  if (request.origin !== CAPTURE_ORIGIN) return json(403, { error: 'wrong origin' });
  if (state.done) return json(409, { error: 'this run is finished' });
  try {
    const body = parseBody(request);
    switch (request.path) {
      case '/api/registration/options':
        return registrationOptions(state, body);
      case '/api/registration':
        return await registration(state, body);
      case '/api/assertion/options':
        return assertionOptions(state);
      case '/api/assertion':
        return await assertion(state, body);
      default:
        return json(404, { error: 'not found' });
    }
  } catch (error) {
    if (error instanceof CaptureError) return json(error.status, { error: error.message });
    if (error instanceof WebAuthnError) return json(422, { error: error.code });
    throw error;
  }
}

const CAPTURE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WebAuthn vector capture</title>
<script src="/capture.js" defer></script>
</head>
<body>
<h1>WebAuthn vector capture</h1>
<p id="mode"></p>
<div id="buttons"></div>
<pre id="log"></pre>
</body>
</html>
`;

// Plain browser JavaScript, served from this origin only (CSP script-src 'self').
const CAPTURE_SCRIPT = `'use strict';
const enc = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const dec = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const log = (line) => { document.getElementById('log').textContent += line + '\\n'; };
async function post(path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
async function register(label) {
  const options = await post('/api/registration/options', { label });
  log(label + ': ' + options.instruction);
  const { instruction, ...publicKey } = options;
  publicKey.challenge = dec(options.challenge);
  publicKey.user = { ...options.user, id: dec(options.user.id) };
  const credential = await navigator.credentials.create({ publicKey });
  const response = credential.response;
  const result = await post('/api/registration', {
    label,
    rawId: enc(credential.rawId),
    clientDataJSON: enc(response.clientDataJSON),
    attestationObject: enc(response.attestationObject),
    transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
  });
  log(label + ': registered ' + JSON.stringify(result.report));
}
async function authenticate() {
  const options = await post('/api/assertion/options', {});
  const publicKey = { ...options, challenge: dec(options.challenge),
    allowCredentials: options.allowCredentials.map((item) => ({ ...item, id: dec(item.id) })) };
  const credential = await navigator.credentials.get({ publicKey });
  const response = credential.response;
  const result = await post('/api/assertion', {
    rawId: enc(credential.rawId),
    clientDataJSON: enc(response.clientDataJSON),
    authenticatorData: enc(response.authenticatorData),
    signature: enc(response.signature),
    userHandle: response.userHandle ? enc(response.userHandle) : null,
  });
  log('saved ' + result.saved + '. Now delete the test passkey from the device.');
}
async function run(mode, label) {
  try {
    await register(label);
    if (mode === 'capture') await authenticate();
  } catch (error) {
    log(label + ': failed: ' + (error && error.message ? error.message : String(error)));
  }
}
(async () => {
  const response = await fetch('/api/mode');
  const { mode, labels } = await response.json();
  document.getElementById('mode').textContent = mode === 'probe'
    ? 'Probe: one throwaway registration per provider. Nothing is saved.'
    : 'Capture: one registration, then one sign-in. The vector is saved once.';
  for (const { label } of labels) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => run(mode, label));
    document.getElementById('buttons').append(button);
  }
})();
`;
