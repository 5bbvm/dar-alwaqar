// TOTP against RFC 4226 and RFC 6238, the keyrings, constant-time comparison and the new encoders.
import { describe, expect, it } from 'vitest';
import { timingSafeEqual, timingSafeEqualText } from './compare.ts';
import {
  fromBase64Url,
  fromHex,
  normaliseCrockford,
  toBase32,
  toBase64,
  toBase64Url,
  toCrockford,
  toHex,
} from './encoding.ts';
import { isKeyring, KeyringError, mac, open, parseKeyring, seal } from './keyring.ts';
import { hotp, newTotpSecret, normaliseTotpCode, TOTP, totpStep, verifyTotp } from './totp.ts';

const RFC_SECRET = new TextEncoder().encode('12345678901234567890');

describe('HOTP (RFC 4226 Appendix D)', () => {
  it.each([
    [0, '755224'],
    [1, '287082'],
    [2, '359152'],
    [3, '969429'],
    [4, '338314'],
    [5, '254676'],
    [6, '287922'],
    [7, '162583'],
    [8, '399871'],
    [9, '520489'],
  ])('counter %i gives %s', async (counter, code) => {
    expect(await hotp(RFC_SECRET, counter)).toBe(code);
  });
});

describe('TOTP (RFC 6238 Appendix B, SHA-1)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('time %i gives %s (8 digits; 6-digit codes are its last six)', async (seconds, code) => {
    const step = totpStep(seconds * 1000);
    expect(await hotp(RFC_SECRET, step, 8)).toBe(code);
    expect(await hotp(RFC_SECRET, step)).toBe(code.slice(2));
  });
});

describe('verifyTotp', () => {
  const now = 1_111_111_111_000;
  const step = totpStep(now);
  const codeAt = (delta: number) => hotp(RFC_SECRET, step + delta);

  it.each([-1, 0, 1])('accepts the code of step t%+i and returns that step', async (delta) => {
    expect(await verifyTotp(RFC_SECRET, await codeAt(delta), now, 0)).toBe(step + delta);
  });

  it.each([-2, 2, 10])('refuses the code of step t%+i (outside the window)', async (delta) => {
    expect(await verifyTotp(RFC_SECRET, await codeAt(delta), now, 0)).toBeNull();
  });

  it('refuses a step that is not after the last used one (replay)', async () => {
    const code = await codeAt(0);
    expect(await verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, await codeAt(-1), now, step)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, await codeAt(1), now, step)).toBe(step + 1);
  });

  it.each(['', '12345', '1234567', '12345a', ' 123456', '١٢٣٤٥٦'])(
    'refuses the malformed code %j',
    async (code) => {
      expect(await verifyTotp(RFC_SECRET, code, now, 0)).toBeNull();
    },
  );

  it('makes random 160-bit secrets', () => {
    const a = newTotpSecret();
    expect(a.length).toBe(TOTP.secretBytes);
    expect(toHex(a)).not.toBe(toHex(newTotpSecret()));
  });
});

const key32 = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

describe('keyrings', () => {
  it('parses a ring; the first entry is current', () => {
    const ring = parseKeyring(`b:${key32()},a:${key32()}`, 'aes-gcm');
    expect(ring.current.id).toBe('b');
    expect([...ring.entries.keys()]).toEqual(['b', 'a']);
  });

  it.each<[string, string, 'aes-gcm' | 'hmac', string]>([
    ['empty', '', 'hmac', 'empty'],
    ['blank', '   ', 'hmac', 'empty'],
    ['no separator', 'abc', 'hmac', 'malformed_entry'],
    ['two separators', `a:b:${key32()}`, 'hmac', 'malformed_entry'],
    ['a trailing comma', `a:${key32()},`, 'hmac', 'malformed_entry'],
    ['an upper-case ID', `A:${key32()}`, 'hmac', 'bad_key_id'],
    ['a long ID', `abcdefghi:${key32()}`, 'hmac', 'bad_key_id'],
    ['a duplicate ID', `a:${key32()},a:${key32()}`, 'hmac', 'duplicate_key_id'],
    ['bad base64', 'a:@@@@', 'hmac', 'bad_base64'],
    ['unpadded base64', 'a:abc', 'hmac', 'bad_base64'],
    ['a short HMAC key', `a:${toBase64(new Uint8Array(31))}`, 'hmac', 'bad_key_length'],
    [
      'an AES key that is not 32 bytes',
      `a:${toBase64(new Uint8Array(48))}`,
      'aes-gcm',
      'bad_key_length',
    ],
  ])('refuses %s, naming the issue and never the value', (_label, value, kind, issue) => {
    let thrown: unknown;
    try {
      parseKeyring(value, kind);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(KeyringError);
    expect((thrown as KeyringError).issue).toBe(issue);
    const [, secret] = value.split(':');
    if (secret !== undefined && secret.length > 8) {
      expect((thrown as Error).message).not.toContain(secret);
    }
    expect(isKeyring(value, kind)).toBe(false);
  });

  it('accepts an HMAC key longer than 32 bytes', () => {
    expect(isKeyring(`a:${toBase64(new Uint8Array(64).fill(1))}`, 'hmac')).toBe(true);
  });

  it('seals and opens; a different AAD, an altered ciphertext or a retired key all fail', async () => {
    const old = key32();
    const ring = parseKeyring(`new:${key32()},old:${old}`, 'aes-gcm');
    const plaintext = crypto.getRandomValues(new Uint8Array(20));
    const sealed = await seal(ring, plaintext, 'mfa.totp.v1|person-a');
    expect(sealed.keyId).toBe('new');
    expect(await open(ring, sealed, 'mfa.totp.v1|person-a')).toEqual(plaintext);
    await expect(open(ring, sealed, 'mfa.totp.v1|person-b')).rejects.toThrow();
    const bytes = Uint8Array.from(atob(sealed.ciphertext), (char) => char.charCodeAt(0));
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    await expect(
      open(ring, { ...sealed, ciphertext: toBase64(bytes) }, 'mfa.totp.v1|person-a'),
    ).rejects.toThrow();
    await expect(
      open(parseKeyring(`old:${old}`, 'aes-gcm'), sealed, 'mfa.totp.v1|person-a'),
    ).rejects.toThrow('not in the keyring');
  });

  it('opens a value sealed under an older key still in the ring (rotation)', async () => {
    const old = key32();
    const sealed = await seal(parseKeyring(`old:${old}`, 'aes-gcm'), new Uint8Array([1, 2]), 'x');
    const rotated = parseKeyring(`new:${key32()},old:${old}`, 'aes-gcm');
    expect(await open(rotated, sealed, 'x')).toEqual(new Uint8Array([1, 2]));
  });

  it('uses a fresh IV for every seal', async () => {
    const ring = parseKeyring(`a:${key32()}`, 'aes-gcm');
    const first = await seal(ring, new Uint8Array(4), 'x');
    const second = await seal(ring, new Uint8Array(4), 'x');
    expect(first.iv).not.toBe(second.iv);
  });

  it('refuses an IV of the wrong length', async () => {
    const ring = parseKeyring(`a:${key32()}`, 'aes-gcm');
    const sealed = await seal(ring, new Uint8Array(4), 'x');
    await expect(open(ring, { ...sealed, iv: toBase64(new Uint8Array(8)) }, 'x')).rejects.toThrow(
      'IV',
    );
  });

  it('MACs under the current key or a named one, and refuses an unknown one', async () => {
    const ring = parseKeyring(`b:${key32()},a:${key32()}`, 'hmac');
    const current = await mac(ring, 'message');
    expect(current).toMatch(/^[0-9a-f]{64}$/);
    expect(await mac(ring, 'message', 'b')).toBe(current);
    expect(await mac(ring, 'message', 'a')).not.toBe(current);
    await expect(mac(ring, 'message', 'z')).rejects.toThrow('not in the keyring');
  });

  it('never uses a ring for the other purpose', async () => {
    const aes = parseKeyring(`a:${key32()}`, 'aes-gcm');
    const hmac = parseKeyring(`a:${key32()}`, 'hmac');
    await expect(mac(aes, 'x')).rejects.toThrow('aes-gcm keyring');
    await expect(seal(hmac, new Uint8Array(1), 'x')).rejects.toThrow('hmac keyring');
    await expect(open(hmac, { keyId: 'a', iv: '', ciphertext: '' }, 'x')).rejects.toThrow(
      'hmac keyring',
    );
  });
});

describe('timingSafeEqual', () => {
  it('compares bytes and text', () => {
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
    expect(timingSafeEqualText('abc', 'abc')).toBe(true);
    expect(timingSafeEqualText('abc', 'abd')).toBe(false);
  });
});

describe('encoders', () => {
  it('round-trips base64url, with and without padding, and refuses malformed input', () => {
    const data = crypto.getRandomValues(new Uint8Array(33));
    expect(fromBase64Url(toBase64Url(data))).toEqual(data);
    expect(fromBase64Url(`${toBase64Url(new Uint8Array([1]))}==`)).toEqual(new Uint8Array([1]));
    expect(() => fromBase64Url('a+b')).toThrow();
    expect(() => fromBase64Url('a')).toThrow();
  });

  it('round-trips hex and refuses malformed input', () => {
    expect(fromHex('00ff10')).toEqual(new Uint8Array([0, 255, 16]));
    expect(fromHex('ABCD')).toEqual(new Uint8Array([0xab, 0xcd]));
    expect(() => fromHex('abc')).toThrow();
    expect(() => fromHex('zz')).toThrow();
  });

  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('encodes %j as base32 %s (RFC 4648 §10, unpadded)', (input, output) => {
    expect(toBase32(new TextEncoder().encode(input))).toBe(output);
  });
});

describe('Crockford base32 (recovery and enrolment codes)', () => {
  it('encodes known values and gives 26 characters for 128 bits', () => {
    expect(toCrockford(new Uint8Array([]))).toBe('');
    expect(toCrockford(new Uint8Array([0]))).toBe('00');
    expect(toCrockford(new Uint8Array([0xff]))).toBe('ZW');
    expect(toCrockford(new TextEncoder().encode('foobar'))).toBe('CSQPYRK1E8');
    const code = toCrockford(crypto.getRandomValues(new Uint8Array(16)));
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('normalises case, spaces, hyphens and the confusable letters, and refuses anything else', () => {
    expect(normaliseCrockford('cs qp-yr k1e8', 10)).toBe('CSQPYRK1E8');
    expect(normaliseCrockford('OIL0', 4)).toBe('0110');
    expect(normaliseCrockford('ABCU', 4)).toBeNull();
    expect(normaliseCrockford('AB*D', 4)).toBeNull();
    expect(normaliseCrockford('ABC', 4)).toBeNull();
    expect(normaliseCrockford('ABCDE', 4)).toBeNull();
  });

  it('round-trips random codes through the normaliser', () => {
    for (let index = 0; index < 50; index += 1) {
      const code = toCrockford(crypto.getRandomValues(new Uint8Array(16)));
      const typed = `${code.slice(0, 13).toLowerCase()}-${code.slice(13)}`;
      expect(normaliseCrockford(typed, 26)).toBe(code);
    }
  });
});

describe('normaliseTotpCode', () => {
  it.each([
    ['123456', '123456'],
    [' 123 456 ', '123456'],
    ['١٢٣٤٥٦', '123456'],
    ['۱۲۳۴۵۶', '123456'],
    ['12٣4۵6', '123456'],
  ])('reads %j as %s', (input, output) => {
    expect(normaliseTotpCode(input)).toBe(output);
  });

  it.each(['12345', '1234567', '12a456', '12-456', '１２３４５６', ''])('refuses %j', (input) => {
    expect(normaliseTotpCode(input)).toBeNull();
  });
});
