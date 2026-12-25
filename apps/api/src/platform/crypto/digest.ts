// Hashes and keyed hashes on WebCrypto (available in workerd and Node alike).
import { fromBase64, toHex } from './encoding.ts';

const encoder = new TextEncoder();

export async function sha256HexOf(bytes: Uint8Array): Promise<string> {
  // The cast only narrows the buffer's type: no caller passes a shared buffer.
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return toHex(new Uint8Array(digest));
}

export const sha256Hex = (text: string): Promise<string> => sha256HexOf(encoder.encode(text));

/**
 * The breached-password list key: the first 16 hex characters of the SHA-256 of the lower-cased,
 * NFKC-normalised password (D-076). Shared by the runtime check and the list generator.
 */
export async function blocklistKey(password: string): Promise<string> {
  return (await sha256Hex(password.normalize('NFKC').toLowerCase())).slice(0, 16);
}

/** HMAC-SHA-256 under a base64 key. The key is imported on first use and cached (S10). */
export function createHmac(base64Key: string): (message: string) => Promise<string> {
  let key: Promise<CryptoKey> | undefined;
  return async (message) => {
    key ??= crypto.subtle.importKey(
      'raw',
      fromBase64(base64Key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await crypto.subtle.sign('HMAC', await key, encoder.encode(message));
    return toHex(new Uint8Array(signature));
  };
}
