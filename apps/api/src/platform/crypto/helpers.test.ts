import { describe, expect, it, vi } from 'vitest';
import { blocklistKey, createHmac, sha256Hex } from './digest.ts';
import { fromBase64, toBase64Url, toHex } from './encoding.ts';
import { randomDigits, randomId, randomToken } from './tokens.ts';

describe('encoding', () => {
  it('encodes hex and base64url without padding', () => {
    expect(toHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
    expect(toBase64Url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(toBase64Url(new Uint8Array([1]))).toBe('AQ');
  });

  it('decodes standard base64, padded or not', () => {
    expect([...fromBase64('AQID')]).toEqual([1, 2, 3]);
    expect([...fromBase64('AQ')]).toEqual([1]);
    expect(() => fromBase64('!!')).toThrow();
  });
});

describe('digests', () => {
  it('hashes with SHA-256 (the empty-string vector)', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('keys the blocklist on the first 16 hex characters of the NFKC, lower-cased password', async () => {
    const key = await blocklistKey('PassWord１２３');
    expect(key).toBe((await sha256Hex('password123')).slice(0, 16));
    expect(key).toMatch(/^[0-9a-f]{16}$/);
  });

  it('computes HMAC-SHA-256 (RFC 4231 test case 2), reusing the imported key', async () => {
    const hmac = createHmac(btoa('Jefe'));
    const expected = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843';
    expect(await hmac('what do ya want for nothing?')).toBe(expected);
    expect(await hmac('what do ya want for nothing?')).toBe(expected);
    expect(await hmac('another message')).not.toBe(expected);
  });
});

describe('tokens', () => {
  it('makes 128-bit hex IDs and 43-character base64url tokens, never repeating', () => {
    const ids = new Set(Array.from({ length: 50 }, randomId));
    const tokens = new Set(Array.from({ length: 50 }, randomToken));
    expect(ids.size).toBe(50);
    expect(tokens.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('makes zero-padded digit strings of the requested length', () => {
    for (let index = 0; index < 200; index += 1) expect(randomDigits(8)).toMatch(/^\d{8}$/);
    expect(randomDigits(1)).toMatch(/^\d$/);
  });

  it('rejects biased samples: values at or above the largest multiple of the range', () => {
    const queue = [4_294_967_295, 4_200_000_000, 123_456_789];
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      if (array instanceof Uint32Array) array[0] = queue.shift() ?? 7;
      return array;
    });
    try {
      // The first two are at or above 42 * 10^8 and are rejected; the third is kept.
      expect(randomDigits(8)).toBe('23456789');
      expect(queue).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});
