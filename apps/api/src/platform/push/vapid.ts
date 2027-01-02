// Who sends the push (T3.2, RFC 8292): one P-256 key pair per environment. The browser ties a phone's address to the
// public half, and every push carries a token signed by the private one. The public half is computed from the
// private one, so the two can never disagree.
import { sha256Hex } from '../crypto/digest.ts';
import { fromBase64Url, toBase64Url, toHex } from '../crypto/encoding.ts';

const KEY = /^[A-Za-z0-9_-]{43}$/;
/** The order of P-256. A private key is a number from 1 to just below it. */
const ORDER = 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551';
export function isVapidKey(value: string): boolean {
  if (!KEY.test(value)) return false;
  const number = toHex(fromBase64Url(value));
  return number < ORDER && /[1-9a-f]/.test(number);
}

/** RFC 8292 allows a day at most. */
export const TOKEN_LIFE_MS = 12 * 60 * 60_000;
/** A token is used again until an hour before it ends: Apple wants at most one new token an hour. */
const TOKEN_REUSE_MS = TOKEN_LIFE_MS - 60 * 60_000;

/** PKCS #8 around a bare P-256 private key (RFC 5208, RFC 5915), which WebCrypto cannot import by itself. */
const PKCS8_PREFIX = Uint8Array.of(
  ...[0x30, 0x41, 0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d],
  ...[0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x04, 0x27],
  ...[0x30, 0x25, 0x02, 0x01, 0x01, 0x04, 0x20],
);
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;

const json = (value: object): string =>
  toBase64Url(new TextEncoder().encode(JSON.stringify(value)));

export interface Vapid {
  /** What the browser is given: the uncompressed point, base64url. */
  readonly publicKey: string;
  /** Names the key pair beside each stored address. */
  readonly keyId: string;
  /** The `Authorization` header for one push service. */
  readonly authorization: (origin: string, now: number) => Promise<string>;
}

/** `subject`: whom a push service can turn to; the app's own address, never a person's. */
export async function createVapid(privateKey: string, subject: string): Promise<Vapid> {
  const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + 32);
  pkcs8.set(PKCS8_PREFIX);
  pkcs8.set(fromBase64Url(privateKey), PKCS8_PREFIX.length);
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, ALGORITHM, true, ['sign']);
  const { x, y } = (await crypto.subtle.exportKey('jwk', key)) as {
    readonly x?: string;
    readonly y?: string;
  };
  if (x === undefined || y === undefined) throw new Error('The push key has no public half.');
  const publicKey = toBase64Url(Uint8Array.of(4, ...fromBase64Url(x), ...fromBase64Url(y)));
  const tokens = new Map<string, { readonly header: Promise<string>; readonly until: number }>();
  const sign = async (origin: string, now: number): Promise<string> => {
    const exp = Math.floor((now + TOKEN_LIFE_MS) / 1_000);
    const signed = `${json({ typ: 'JWT', alg: 'ES256' })}.${json({ aud: origin, exp, sub: subject })}`;
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(signed),
    );
    return `vapid t=${signed}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey}`;
  };
  return {
    publicKey,
    keyId: (await sha256Hex(publicKey)).slice(0, 16),
    async authorization(origin, now) {
      const held = tokens.get(origin);
      if (held !== undefined && now < held.until) return held.header;
      // Held before it is signed, so that the phones of one run share it.
      const header = sign(origin, now);
      tokens.set(origin, { header, until: now + TOKEN_REUSE_MS });
      header.catch(() => tokens.delete(origin));
      return header;
    },
  };
}
