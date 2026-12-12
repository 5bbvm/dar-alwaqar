// clientDataJSON (WebAuthn L3 §5.8.1). It is size-capped before decoding, decoded as strict UTF-8 (a
// leading byte-order mark is stripped, as the spec requires), and parsed as a JSON object whose known
// members must have the right types. Unknown members are allowed (§7.1 step 6). The verifier hashes
// the bytes as received, never a re-serialisation.
import { WebAuthnError } from './errors.ts';

/** Real client data is a few hundred bytes; anything near this is not from a browser. */
export const MAX_CLIENT_DATA_BYTES = 2048;

// `ignoreBOM: false` makes the decoder strip a leading byte-order mark (§7.1 step 5, §7.2 step 8).
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

export interface ClientData {
  readonly type: string;
  readonly challenge: string;
  readonly origin: string;
  readonly crossOrigin: boolean | undefined;
  readonly topOrigin: string | undefined;
}

const malformed = (): WebAuthnError => new WebAuthnError('client_data_malformed');

export function parseClientData(bytes: Uint8Array): ClientData {
  if (bytes.length === 0 || bytes.length > MAX_CLIENT_DATA_BYTES) throw malformed();
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    throw malformed();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw malformed();
  const type: unknown = Reflect.get(parsed, 'type');
  const challenge: unknown = Reflect.get(parsed, 'challenge');
  const origin: unknown = Reflect.get(parsed, 'origin');
  const crossOrigin: unknown = Reflect.get(parsed, 'crossOrigin');
  const topOrigin: unknown = Reflect.get(parsed, 'topOrigin');
  if (typeof type !== 'string' || typeof challenge !== 'string' || typeof origin !== 'string') {
    throw malformed();
  }
  if (crossOrigin !== undefined && typeof crossOrigin !== 'boolean') throw malformed();
  if (topOrigin !== undefined && typeof topOrigin !== 'string') throw malformed();
  return { type, challenge, origin, crossOrigin, topOrigin };
}
