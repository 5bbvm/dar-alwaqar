import { describe, expect, it } from 'vitest';
import { blocklistKey } from '../../src/platform/crypto/digest.ts';
import {
  assertChecksum,
  KEYS_PER_STATEMENT,
  keysFor,
  parseWordlist,
  renderMigration,
  sha256OfBytes,
  splitKeys,
} from './blocklist.ts';

// A synthetic list: these strings are made up for the test and are not from any real source.
const WORDS = ['Sunny Morning', 'sunny morning', 'short', '', 'blue kettle stove', 'x'.repeat(129)];

describe('parseWordlist', () => {
  it('keeps one password per line and skips blanks and lengths the policy never checks', () => {
    expect(parseWordlist(WORDS.join('\r\n'))).toEqual([
      'Sunny Morning',
      'sunny morning',
      'blue kettle stove',
    ]);
  });

  it('skips a line that is not well-formed Unicode', () => {
    expect(parseWordlist('abcdefgh\nabcdefg\ud800h')).toEqual(['abcdefgh']);
  });
});

describe('keysFor', () => {
  it('uses the runtime key, folds case, and returns sorted distinct keys', async () => {
    const keys = await keysFor(['Sunny Morning', 'sunny morning', 'blue kettle stove']);
    expect(keys).toHaveLength(2);
    expect(keys).toContain(await blocklistKey('SUNNY MORNING'));
    expect([...keys].sort()).toEqual(keys);
  });
});

describe('renderMigration', () => {
  it('writes insert statements of at most the chunk size, with a header', () => {
    const keys = Array.from({ length: KEYS_PER_STATEMENT + 1 }, (_, i) =>
      i.toString(16).padStart(16, '0'),
    );
    const text = renderMigration(keys, 'synthetic');
    expect(text).toContain('Source: synthetic.');
    expect(text.match(/INSERT OR IGNORE INTO password_blocklist/g)).toHaveLength(2);
    expect(text).toContain(`('${keys[0]}')`);
    expect(text.endsWith(';\n')).toBe(true);
  });

  it('refuses a key that is not 16 hex characters, so nothing else can reach the SQL', () => {
    expect(() => renderMigration(["abc'); DROP TABLE people; --"], 's')).toThrow('16 hex');
    expect(() => renderMigration(['ABCDEF0123456789'], 's')).toThrow('16 hex');
  });
});

describe('splitKeys', () => {
  it('keeps every key once, in order, whatever the number of parts', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'];
    for (const parts of [1, 2, 3, 5]) {
      const split = splitKeys(keys, parts);
      expect(split).toHaveLength(parts);
      expect(split.flat()).toEqual(keys);
    }
  });
});

describe('assertChecksum', () => {
  const bytes = new TextEncoder().encode('synthetic list');
  it('accepts the pinned checksum and refuses any other', () => {
    expect(() => assertChecksum(bytes, sha256OfBytes(bytes))).not.toThrow();
    expect(() => assertChecksum(bytes, '0'.repeat(64))).toThrow('pinned');
    expect(() => assertChecksum(bytes, 'nope')).toThrow('64');
  });
});
