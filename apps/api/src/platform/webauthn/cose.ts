// COSE public keys (RFC 9052/9053) to WebCrypto keys, for the two algorithms we allow (D-091):
// ES256 (EC2, P-256, alg -7) and RS256 (RSA, PKCS#1 v1.5 with SHA-256, alg -257). The declared `alg`
// must match the key type, EC2 coordinates must be 32 bytes each, and an RSA modulus must be 2048 to
// 4096 bits with the exponent exactly 65537. WebCrypto itself refuses a point that is not on the curve.
import { toBase64Url } from '../crypto/encoding.ts';
import { type CborValue, decodeCbor, isCborBytes, isCborMap } from './cbor.ts';
import { WebAuthnError } from './errors.ts';

export const COSE_ALG = { ES256: -7, RS256: -257 } as const;
export type CoseAlgorithm = (typeof COSE_ALG)[keyof typeof COSE_ALG];
export const ALLOWED_ALGORITHMS: readonly CoseAlgorithm[] = [COSE_ALG.ES256, COSE_ALG.RS256];

const KTY_EC2 = 2;
const KTY_RSA = 3;
const CRV_P256 = 1;
const RSA_MIN_BITS = 2048;
const RSA_MAX_BITS = 4096;

export interface PublicKey {
  readonly alg: CoseAlgorithm;
  readonly key: CryptoKey;
}

const invalid = (): WebAuthnError => new WebAuthnError('cose_key_invalid');

/** The modulus length in bits, ignoring leading zero bytes. */
function bitLength(bytes: Uint8Array): number {
  let index = 0;
  while (index < bytes.length && bytes[index] === 0) index += 1;
  if (index === bytes.length) return 0;
  return (bytes.length - index - 1) * 8 + (32 - Math.clz32(bytes[index] ?? 0));
}

function stripLeadingZeros(bytes: Uint8Array): Uint8Array {
  let index = 0;
  while (index < bytes.length - 1 && bytes[index] === 0) index += 1;
  return bytes.subarray(index);
}

/** The algorithm a COSE key map declares, if it is one we allow. */
export function coseAlgorithm(map: ReadonlyMap<number | string, CborValue>): CoseAlgorithm {
  const alg = map.get(3);
  if (alg !== COSE_ALG.ES256 && alg !== COSE_ALG.RS256) {
    throw new WebAuthnError('algorithm_not_allowed');
  }
  return alg;
}

/** Imports a decoded COSE key map. Unknown labels are ignored; known ones must be well formed. */
export async function importCoseKey(value: CborValue): Promise<PublicKey> {
  if (!isCborMap(value)) throw invalid();
  const alg = coseAlgorithm(value);
  const kty = value.get(1);
  try {
    if (alg === COSE_ALG.ES256) {
      const x = value.get(-2);
      const y = value.get(-3);
      if (kty !== KTY_EC2 || value.get(-1) !== CRV_P256) throw invalid();
      if (!isCborBytes(x) || !isCborBytes(y) || x.length !== 32 || y.length !== 32) throw invalid();
      const raw = new Uint8Array(65);
      raw[0] = 0x04;
      raw.set(x, 1);
      raw.set(y, 33);
      const key = await crypto.subtle.importKey(
        'raw',
        raw,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      return { alg, key };
    }
    const n = value.get(-1);
    const e = value.get(-2);
    if (kty !== KTY_RSA || !isCborBytes(n) || !isCborBytes(e)) throw invalid();
    const bits = bitLength(n);
    if (bits < RSA_MIN_BITS || bits > RSA_MAX_BITS) throw invalid();
    const exponent = stripLeadingZeros(e);
    if (exponent.length !== 3 || exponent[0] !== 1 || exponent[1] !== 0 || exponent[2] !== 1) {
      throw invalid();
    }
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: toBase64Url(stripLeadingZeros(n)), e: 'AQAB', alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return { alg, key };
  } catch (error) {
    if (error instanceof WebAuthnError) throw error;
    // WebCrypto refused the key material (for example a point off the curve).
    throw invalid();
  }
}

/** Imports a stored COSE key (its CBOR bytes, as kept in the database). */
export function importStoredCoseKey(bytes: Uint8Array): Promise<PublicKey> {
  return importCoseKey(decodeCbor(bytes));
}
