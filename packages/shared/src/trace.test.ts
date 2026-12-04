import { describe, expect, it } from 'vitest';
import { continueTrace, isTraceId, startTrace, traceIdFromBytes } from './trace.ts';

const ID_A = 'a'.repeat(32);
const ID_B = 'b'.repeat(32);
const ID_C = 'c'.repeat(32);

describe('trace IDs', () => {
  it('formats 16 bytes as 32 lowercase hex characters', () => {
    const bytes = Uint8Array.from({ length: 16 }, (_, index) => index * 17);
    expect(traceIdFromBytes(bytes)).toBe('00112233445566778899aabbccddeeff');
  });

  it('rejects the wrong length and the all-zero ID', () => {
    expect(traceIdFromBytes(new Uint8Array(15))).toBeUndefined();
    expect(traceIdFromBytes(new Uint8Array(16))).toBeUndefined();
  });

  it.each([
    ['uppercase', 'A'.repeat(32)],
    ['a UUID with dashes', '01234567-89ab-cdef-0123-456789abcdef'],
    ['too short', 'a'.repeat(31)],
    ['all zeros', '0'.repeat(32)],
  ])('rejects %s', (_label, value) => {
    expect(isTraceId(value)).toBe(false);
  });
});

describe('trace contexts', () => {
  it('starts a chain with itself as correlation and no cause', () => {
    expect(startTrace('http', ID_A)).toEqual({
      requestId: ID_A,
      correlationId: ID_A,
      causationId: null,
      origin: 'http',
    });
  });

  it('continues a chain with the stored correlation and causation IDs', () => {
    expect(continueTrace({ correlationId: ID_A, causationId: ID_B }, 'queue', ID_C)).toEqual({
      requestId: ID_C,
      correlationId: ID_A,
      causationId: ID_B,
      origin: 'queue',
    });
  });
});
