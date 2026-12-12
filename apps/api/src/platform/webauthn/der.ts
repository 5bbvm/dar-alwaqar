// ES256 signatures arrive DER-encoded (an ASN.1 SEQUENCE of two INTEGERs, r and s); WebCrypto verifies
// the IEEE P1363 form (r || s, 32 bytes each). The parser is strict because the bytes come from the
// client: minimal encodings only, positive non-zero values of at most 32 bytes, no trailing bytes.
import { WebAuthnError } from './errors.ts';

const SCALAR_BYTES = 32;

const malformed = (): WebAuthnError => new WebAuthnError('der_malformed');

/** Reads one INTEGER at `offset`; returns its 32-byte left-padded value and where it ends. */
function readInteger(der: Uint8Array, offset: number): { value: Uint8Array; end: number } {
  if (der[offset] !== 0x02) throw malformed();
  const length = der[offset + 1];
  // At most 33 bytes: 32 plus one leading zero. A long-form length is never needed here.
  if (length === undefined || length < 1 || length > SCALAR_BYTES + 1) throw malformed();
  const start = offset + 2;
  const end = start + length;
  if (end > der.length) throw malformed();
  let content = der.subarray(start, end);
  const first = content[0] ?? 0;
  if ((first & 0x80) !== 0) throw malformed(); // a negative INTEGER
  if (first === 0x00) {
    // A leading zero is allowed only to keep a high bit from reading as a sign (minimal encoding).
    if (content.length === 1 || ((content[1] ?? 0) & 0x80) === 0) throw malformed();
    content = content.subarray(1);
  }
  if (content.length > SCALAR_BYTES) throw malformed();
  if (content.every((byte) => byte === 0)) throw malformed();
  const value = new Uint8Array(SCALAR_BYTES);
  value.set(content, SCALAR_BYTES - content.length);
  return { value, end };
}

/** DER `SEQUENCE { INTEGER r, INTEGER s }` to the 64-byte P1363 form. */
export function derToP1363(der: Uint8Array): Uint8Array<ArrayBuffer> {
  if (der.length < 8 || der[0] !== 0x30) throw malformed();
  const length = der[1];
  // The longest valid signature is 2 + 2 * 35 = 72 bytes, so the length is always short-form.
  if (length === undefined || length >= 0x80 || length + 2 !== der.length) throw malformed();
  const r = readInteger(der, 2);
  const s = readInteger(der, r.end);
  if (s.end !== der.length) throw malformed();
  const out = new Uint8Array(SCALAR_BYTES * 2);
  out.set(r.value, 0);
  out.set(s.value, SCALAR_BYTES);
  return out;
}
