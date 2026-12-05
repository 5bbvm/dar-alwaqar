// A strict CBOR (RFC 8949) decoder limited to what WebAuthn needs (D-091). It reads definite-length
// unsigned and negative integers, byte strings, UTF-8 text strings, arrays, maps, and the simple values
// true and false. Everything else (tags, floats, null, undefined, other simple values, indefinite
// lengths, reserved additional-information values) is refused, as are integers whose magnitude exceeds
// 2^53 - 1, duplicate map keys and map keys that are neither integers nor text. Input size, nesting
// depth and the total number of items are capped, so no input can make the decoder do unbounded work.
// Map keys may come in any order: WebAuthn does not require canonical CBOR from clients.
import { WebAuthnError } from './errors.ts';

export type CborMapKey = number | string;
export type CborValue =
  | number
  | string
  | boolean
  | Uint8Array
  | readonly CborValue[]
  | ReadonlyMap<CborMapKey, CborValue>;

export const CBOR_LIMITS = {
  /** The largest input accepted, in bytes. Attestation objects with a certificate chain fit easily. */
  maxBytes: 16 * 1024,
  /** The deepest nesting of arrays and maps. */
  maxDepth: 8,
  /** The most items (of any kind) in one input. */
  maxItems: 256,
} as const;

const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

interface State {
  readonly bytes: Uint8Array;
  offset: number;
  items: number;
}

const malformed = (): WebAuthnError => new WebAuthnError('cbor_malformed');

function need(state: State, count: number): void {
  if (count > state.bytes.length - state.offset) throw malformed();
}

function readByte(state: State): number {
  need(state, 1);
  const byte = state.bytes[state.offset] ?? 0;
  state.offset += 1;
  return byte;
}

/** The argument of a head: a length or a value, at most 2^53 - 1. */
function readArgument(state: State, info: number): number {
  if (info < 24) return info;
  if (info === 24) return readByte(state);
  if (info === 25) {
    need(state, 2);
    const value = ((state.bytes[state.offset] ?? 0) << 8) | (state.bytes[state.offset + 1] ?? 0);
    state.offset += 2;
    return value;
  }
  if (info === 26) {
    need(state, 4);
    const view = new DataView(state.bytes.buffer, state.bytes.byteOffset + state.offset, 4);
    state.offset += 4;
    return view.getUint32(0);
  }
  if (info === 27) {
    need(state, 8);
    const view = new DataView(state.bytes.buffer, state.bytes.byteOffset + state.offset, 8);
    state.offset += 8;
    const high = view.getUint32(0);
    const low = view.getUint32(4);
    // 2^53 - 1 has a high word of 0x001fffff: anything above cannot be a safe integer.
    if (high > 0x1fffff) throw new WebAuthnError('cbor_unsupported');
    return high * 2 ** 32 + low;
  }
  // 28 to 30 are reserved; 31 means an indefinite length (or a break), which is never accepted.
  throw new WebAuthnError('cbor_unsupported');
}

function readItem(state: State, depth: number): CborValue {
  state.items += 1;
  if (state.items > CBOR_LIMITS.maxItems) throw new WebAuthnError('cbor_too_large');
  const head = readByte(state);
  const major = head >> 5;
  const info = head & 0x1f;
  switch (major) {
    case 0:
      return readArgument(state, info);
    case 1: {
      const magnitude = readArgument(state, info);
      // -1 - n must stay within -(2^53 - 1).
      if (magnitude > Number.MAX_SAFE_INTEGER - 1) throw new WebAuthnError('cbor_unsupported');
      return -1 - magnitude;
    }
    case 2: {
      const length = readArgument(state, info);
      need(state, length);
      const value = state.bytes.slice(state.offset, state.offset + length);
      state.offset += length;
      return value;
    }
    case 3: {
      const length = readArgument(state, info);
      need(state, length);
      const raw = state.bytes.subarray(state.offset, state.offset + length);
      state.offset += length;
      try {
        return textDecoder.decode(raw);
      } catch {
        throw malformed();
      }
    }
    case 4: {
      if (depth >= CBOR_LIMITS.maxDepth) throw new WebAuthnError('cbor_too_large');
      const count = readArgument(state, info);
      // Every item takes at least one byte, so a count beyond the remaining bytes is a lie.
      need(state, count);
      const items: CborValue[] = [];
      for (let index = 0; index < count; index += 1) items.push(readItem(state, depth + 1));
      return items;
    }
    case 5: {
      if (depth >= CBOR_LIMITS.maxDepth) throw new WebAuthnError('cbor_too_large');
      const count = readArgument(state, info);
      need(state, count * 2);
      const map = new Map<CborMapKey, CborValue>();
      for (let index = 0; index < count; index += 1) {
        const key = readItem(state, depth + 1);
        if (typeof key !== 'number' && typeof key !== 'string') {
          throw new WebAuthnError('cbor_unsupported');
        }
        if (map.has(key)) throw malformed();
        map.set(key, readItem(state, depth + 1));
      }
      return map;
    }
    case 7:
      if (info === 20) return false;
      if (info === 21) return true;
      throw new WebAuthnError('cbor_unsupported');
    default:
      // Major type 6: tags are never accepted.
      throw new WebAuthnError('cbor_unsupported');
  }
}

function startState(bytes: Uint8Array, offset: number): State {
  if (bytes.length > CBOR_LIMITS.maxBytes) throw new WebAuthnError('cbor_too_large');
  if (!Number.isInteger(offset) || offset < 0 || offset > bytes.length) throw malformed();
  return { bytes, offset, items: 0 };
}

/** Decodes exactly one item that fills the whole input: a trailing byte is an error. */
export function decodeCbor(bytes: Uint8Array): CborValue {
  const state = startState(bytes, 0);
  const value = readItem(state, 0);
  if (state.offset !== bytes.length) throw malformed();
  return value;
}

/**
 * Decodes one item starting at `offset` and says where it ends. For CBOR embedded in a larger binary
 * structure (the COSE key and the extensions inside authenticator data); the caller checks what
 * follows.
 */
export function decodeCborPrefix(
  bytes: Uint8Array,
  offset: number,
): { readonly value: CborValue; readonly end: number } {
  const state = startState(bytes, offset);
  const value = readItem(state, 0);
  return { value, end: state.offset };
}

/** Narrowing helpers for decoded values. */
export const isCborMap = (value: CborValue): value is ReadonlyMap<CborMapKey, CborValue> =>
  value instanceof Map;
export const isCborBytes = (value: CborValue | undefined): value is Uint8Array =>
  value instanceof Uint8Array;
