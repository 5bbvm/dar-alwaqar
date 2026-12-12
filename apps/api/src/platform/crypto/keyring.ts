// Keyrings for MFA secrets (design §3.6, D-091). A ring is `id:base64,id:base64,...`; the first entry is
// current (used to encrypt and to MAC), the rest only decrypt or verify, so a key can be rotated
// without downtime. Two rings exist and never share a key: AES-256-GCM for TOTP secrets and
// HMAC-SHA-256 for recovery and enrolment codes. Parsing errors name the problem, never a key value.
import { fromBase64, toBase64, toHex } from './encoding.ts';

export type KeyringKind = 'aes-gcm' | 'hmac';

export interface KeyEntry {
  readonly id: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface Keyring {
  readonly kind: KeyringKind;
  /** The first entry: used for every new encryption or MAC. */
  readonly current: KeyEntry;
  readonly entries: ReadonlyMap<string, KeyEntry>;
}

const KEY_ID = /^[a-z0-9]{1,8}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const AES_KEY_BYTES = 32;
const HMAC_MIN_KEY_BYTES = 32;
const IV_BYTES = 12;

/** Why a ring was refused: a closed code, safe to log. */
export type KeyringIssue =
  | 'empty'
  | 'malformed_entry'
  | 'bad_key_id'
  | 'duplicate_key_id'
  | 'bad_base64'
  | 'bad_key_length';

export class KeyringError extends Error {
  readonly issue: KeyringIssue;

  constructor(issue: KeyringIssue) {
    super(`Invalid keyring: ${issue}`);
    this.name = 'KeyringError';
    this.issue = issue;
  }
}

export function parseKeyring(value: string, kind: KeyringKind): Keyring {
  const parts = value.split(',');
  if (value.trim() === '') throw new KeyringError('empty');
  const entries = new Map<string, KeyEntry>();
  let current: KeyEntry | undefined;
  for (const part of parts) {
    const separator = part.indexOf(':');
    if (separator < 0 || separator !== part.lastIndexOf(':')) {
      throw new KeyringError('malformed_entry');
    }
    const id = part.slice(0, separator);
    const encoded = part.slice(separator + 1);
    if (!KEY_ID.test(id)) throw new KeyringError('bad_key_id');
    if (entries.has(id)) throw new KeyringError('duplicate_key_id');
    if (!BASE64.test(encoded) || encoded.length % 4 !== 0) throw new KeyringError('bad_base64');
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = fromBase64(encoded);
    } catch {
      throw new KeyringError('bad_base64');
    }
    const lengthOk =
      kind === 'aes-gcm' ? bytes.length === AES_KEY_BYTES : bytes.length >= HMAC_MIN_KEY_BYTES;
    if (!lengthOk) throw new KeyringError('bad_key_length');
    const entry = { id, bytes };
    entries.set(id, entry);
    current ??= entry;
  }
  if (current === undefined) throw new KeyringError('empty');
  return { kind, current, entries };
}

/** Whether a value is a valid ring of this kind (for configuration validation). */
export function isKeyring(value: string, kind: KeyringKind): boolean {
  try {
    parseKeyring(value, kind);
    return true;
  } catch {
    return false;
  }
}

const encoder = new TextEncoder();

/** Imports a key once per ring entry and caches it. */
function keyCache(usage: 'aes' | 'hmac') {
  const cache = new WeakMap<KeyEntry, Promise<CryptoKey>>();
  return (entry: KeyEntry): Promise<CryptoKey> => {
    let key = cache.get(entry);
    if (key === undefined) {
      key =
        usage === 'aes'
          ? crypto.subtle.importKey('raw', entry.bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
          : crypto.subtle.importKey('raw', entry.bytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
              'sign',
            ]);
      cache.set(entry, key);
    }
    return key;
  };
}
const aesKey = keyCache('aes');
const hmacKey = keyCache('hmac');

export interface Sealed {
  readonly keyId: string;
  /** Base64 of the 96-bit IV. */
  readonly iv: string;
  /** Base64 of the ciphertext with its 128-bit tag. */
  readonly ciphertext: string;
}

function requireKind(ring: Keyring, kind: KeyringKind): void {
  if (ring.kind !== kind) throw new Error(`A ${ring.kind} keyring was used for ${kind}.`);
}

/** Encrypts under the current key with a fresh random IV. `aad` binds the ciphertext to its row. */
export async function seal(ring: Keyring, plaintext: Uint8Array, aad: string): Promise<Sealed> {
  requireKind(ring, 'aes-gcm');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    await aesKey(ring.current),
    plaintext as Uint8Array<ArrayBuffer>,
  );
  return {
    keyId: ring.current.id,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

/** Decrypts; throws if the key is unknown, the data was altered, or the AAD differs. */
export async function open(ring: Keyring, sealed: Sealed, aad: string): Promise<Uint8Array> {
  requireKind(ring, 'aes-gcm');
  const entry = ring.entries.get(sealed.keyId);
  if (entry === undefined) throw new Error('The sealing key is not in the keyring.');
  const iv = fromBase64(sealed.iv);
  if (iv.length !== IV_BYTES) throw new Error('The IV has the wrong length.');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    await aesKey(entry),
    fromBase64(sealed.ciphertext),
  );
  return new Uint8Array(plaintext);
}

/** HMAC-SHA-256 of `message` under the ring entry `keyId` (the current key by default), as hex. */
export async function mac(ring: Keyring, message: string, keyId?: string): Promise<string> {
  requireKind(ring, 'hmac');
  const entry = keyId === undefined ? ring.current : ring.entries.get(keyId);
  if (entry === undefined) throw new Error('The MAC key is not in the keyring.');
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(entry), encoder.encode(message));
  return toHex(new Uint8Array(signature));
}
