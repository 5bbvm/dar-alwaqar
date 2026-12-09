// A software WebAuthn authenticator for tests (design §8): real ES256 (P-256) or RS256 (2048-bit) keys
// from WebCrypto, producing registration and assertion responses byte-for-byte in the WebAuthn
// format. Every field can be overridden, so the negative matrix can break exactly one thing at a time.
// Real-browser vectors (D-091) complement it; they live in `testing/webauthn-vectors/`.
import { toBase64Url } from '../platform/crypto/encoding.ts';
import { FLAGS } from '../platform/webauthn/authenticator-data.ts';
import { concatBytes, type Encodable, encodeCbor } from './cbor-encode.ts';

export type SoftAlgorithm = -7 | -257;

export interface ClientDataOverrides {
  readonly [key: string]: unknown;
}

export interface CeremonyOptions {
  readonly challenge: Uint8Array;
  readonly origin: string;
  readonly rpId: string;
  /** The whole flags byte; defaults to UP | UV (plus AT at registration). */
  readonly flags?: number;
  readonly signCount?: number;
  /** Members to add, replace or (with `undefined`) remove in clientDataJSON. */
  readonly clientData?: ClientDataOverrides;
  /** Use these exact clientDataJSON bytes instead. */
  readonly clientDataBytes?: Uint8Array;
  /** An extensions map to append (sets ED unless `flags` says otherwise). */
  readonly extensions?: ReadonlyMap<number | string, Encodable>;
  /** Replaces the rpIdHash. */
  readonly rpIdHash?: Uint8Array;
}

export interface RegistrationOptions extends CeremonyOptions {
  readonly fmt?: string;
  readonly attStmt?: ReadonlyMap<number | string, Encodable>;
  /** Replaces the COSE key bytes in the attested credential data. */
  readonly coseKey?: Uint8Array;
  readonly credentialId?: Uint8Array;
  readonly aaguid?: Uint8Array;
}

export interface AssertionOptions extends CeremonyOptions {
  readonly userHandle?: Uint8Array | null;
  /** Signs these bytes instead of authData || hash (to produce a wrong signature). */
  readonly signOver?: Uint8Array;
}

export interface Registration {
  readonly clientDataJSON: Uint8Array<ArrayBuffer>;
  readonly attestationObject: Uint8Array<ArrayBuffer>;
  readonly authData: Uint8Array<ArrayBuffer>;
}

export interface Assertion {
  readonly clientDataJSON: Uint8Array<ArrayBuffer>;
  readonly authenticatorData: Uint8Array<ArrayBuffer>;
  readonly signature: Uint8Array<ArrayBuffer>;
  readonly userHandle: Uint8Array | null;
}

export interface SoftAuthenticator {
  readonly alg: SoftAlgorithm;
  readonly credentialId: Uint8Array<ArrayBuffer>;
  /** The credential's COSE public key, as the authenticator reports it. */
  readonly coseKey: Uint8Array<ArrayBuffer>;
  register(options: RegistrationOptions): Promise<Registration>;
  assert(options: AssertionOptions): Promise<Assertion>;
}

const encoder = new TextEncoder();

async function sha256(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

function fromBase64UrlLoose(value: string): Uint8Array<ArrayBuffer> {
  const standard = value.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(standard.padEnd(Math.ceil(standard.length / 4) * 4, '=')), (char) =>
    char.charCodeAt(0),
  );
}

/** Minimal DER INTEGER for an unsigned big-endian value. */
function derInteger(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  let body = bytes.subarray(start);
  if (((body[0] ?? 0) & 0x80) !== 0) body = concatBytes(new Uint8Array([0]), body);
  return concatBytes(new Uint8Array([0x02, body.length]), body);
}

/** WebCrypto's P1363 ECDSA signature (r || s) to the DER form authenticators send. */
export function p1363ToDer(signature: Uint8Array): Uint8Array<ArrayBuffer> {
  const r = derInteger(signature.subarray(0, 32));
  const s = derInteger(signature.subarray(32, 64));
  return concatBytes(new Uint8Array([0x30, r.length + s.length]), r, s);
}

function clientDataBytes(type: string, options: CeremonyOptions): Uint8Array<ArrayBuffer> {
  if (options.clientDataBytes !== undefined) return Uint8Array.from(options.clientDataBytes);
  const data: Record<string, unknown> = {
    type,
    challenge: toBase64Url(options.challenge),
    origin: options.origin,
    crossOrigin: false,
  };
  for (const [key, value] of Object.entries(options.clientData ?? {})) {
    if (value === undefined) delete data[key];
    else data[key] = value;
  }
  return Uint8Array.from(encoder.encode(JSON.stringify(data)));
}

function header(flags: number, signCount: number, rpIdHash: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(37);
  out.set(rpIdHash, 0);
  out[32] = flags;
  new DataView(out.buffer).setUint32(33, signCount);
  return out;
}

export async function createSoftAuthenticator(
  alg: SoftAlgorithm = -7,
  credentialId: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(32)),
): Promise<SoftAuthenticator> {
  const pair = (
    alg === -7
      ? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
          'sign',
          'verify',
        ])
      : await crypto.subtle.generateKey(
          {
            name: 'RSASSA-PKCS1-v1_5',
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: 'SHA-256',
          },
          true,
          ['sign', 'verify'],
        )
  ) as { readonly publicKey: CryptoKey; readonly privateKey: CryptoKey };
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as {
    x?: string;
    y?: string;
    n?: string;
    e?: string;
  };
  const coseKey =
    alg === -7
      ? encodeCbor(
          new Map<number, Encodable>([
            [1, 2],
            [3, -7],
            [-1, 1],
            [-2, fromBase64UrlLoose(jwk.x ?? '')],
            [-3, fromBase64UrlLoose(jwk.y ?? '')],
          ]),
        )
      : encodeCbor(
          new Map<number, Encodable>([
            [1, 3],
            [3, -257],
            [-1, fromBase64UrlLoose(jwk.n ?? '')],
            [-2, fromBase64UrlLoose(jwk.e ?? '')],
          ]),
        );

  async function sign(data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    if (alg === -7) {
      const raw = new Uint8Array(
        await crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          pair.privateKey,
          data as Uint8Array<ArrayBuffer>,
        ),
      );
      return p1363ToDer(raw);
    }
    return new Uint8Array(
      await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        pair.privateKey,
        data as Uint8Array<ArrayBuffer>,
      ),
    );
  }

  return {
    alg,
    credentialId,
    coseKey,
    async register(options) {
      const clientDataJSON = clientDataBytes('webauthn.create', options);
      const hasExtensions = options.extensions !== undefined;
      const flags =
        options.flags ?? FLAGS.UP | FLAGS.UV | FLAGS.AT | (hasExtensions ? FLAGS.ED : 0);
      const id = options.credentialId ?? credentialId;
      const idLength = new Uint8Array(2);
      new DataView(idLength.buffer).setUint16(0, id.length);
      const authData = concatBytes(
        header(
          flags,
          options.signCount ?? 0,
          options.rpIdHash ?? (await sha256(encoder.encode(options.rpId))),
        ),
        options.aaguid ?? new Uint8Array(16),
        idLength,
        id,
        options.coseKey ?? coseKey,
        hasExtensions ? encodeCbor(options.extensions) : new Uint8Array(0),
      );
      const attestationObject = encodeCbor(
        new Map<string, Encodable>([
          ['fmt', options.fmt ?? 'none'],
          ['attStmt', options.attStmt ?? new Map()],
          ['authData', authData],
        ]),
      );
      return { clientDataJSON, attestationObject, authData };
    },
    async assert(options) {
      const clientDataJSON = clientDataBytes('webauthn.get', options);
      const hasExtensions = options.extensions !== undefined;
      const flags = options.flags ?? FLAGS.UP | FLAGS.UV | (hasExtensions ? FLAGS.ED : 0);
      const authenticatorData = concatBytes(
        header(
          flags,
          options.signCount ?? 0,
          options.rpIdHash ?? (await sha256(encoder.encode(options.rpId))),
        ),
        hasExtensions ? encodeCbor(options.extensions) : new Uint8Array(0),
      );
      const signed =
        options.signOver ?? concatBytes(authenticatorData, await sha256(clientDataJSON));
      return {
        clientDataJSON,
        authenticatorData,
        signature: await sign(signed),
        userHandle: options.userHandle === undefined ? null : options.userHandle,
      };
    },
  };
}
