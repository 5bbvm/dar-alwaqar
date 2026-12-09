// Constant-time comparison. The loop always visits every byte of equal-length inputs, so the time taken
// does not reveal where they differ. A length difference returns false at once: lengths here are public
// (fixed-size codes, hashes and challenges).

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

const encoder = new TextEncoder();

/** The same comparison over the UTF-8 bytes of two strings. */
export function timingSafeEqualText(a: string, b: string): boolean {
  return timingSafeEqual(encoder.encode(a), encoder.encode(b));
}
