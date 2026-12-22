// The committed breached-password data (D-076, D-106): well formed, complete, within D1's statement
// limit and our size per request, and found by the runtime's own key.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { blocklistKey } from '../../src/platform/crypto/digest.ts';
import { isBlocklistData } from './migrations.ts';

const folder = join(import.meta.dirname, '..', '..', 'migrations');
const files = readdirSync(folder).filter(isBlocklistData).sort();
const texts = files.map((name) => readFileSync(join(folder, name), 'utf8'));
/** D1 refuses a longer statement. */
const MAX_STATEMENT_BYTES = 100_000;
/** Ours: a migration is sent as one request, and the size accepted is not documented. */
const MAX_FILE_BYTES = 600_000;

describe('the breached-password migrations', () => {
  it('hold only comments and hex keys, in small enough pieces', () => {
    expect(files).toHaveLength(2);
    for (const text of texts) {
      expect(text.length).toBeLessThan(MAX_FILE_BYTES);
      const body = text.replaceAll(/^-- .*$/gm, '').trim();
      for (const statement of body.split(';').filter((part) => part.trim() !== '')) {
        expect(statement.length).toBeLessThan(MAX_STATEMENT_BYTES);
        expect(
          statement
            .trim()
            .replace('INSERT OR IGNORE INTO password_blocklist (hash) VALUES', '')
            .replaceAll(/\s*\('[0-9a-f]{16}'\),?/g, ''),
        ).toBe('');
      }
    }
  });

  it('load every key the headers promise, twice without change, and block a common password', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(join(folder, '0003_password_blocklist.sql'), 'utf8'));
    for (const text of [...texts, ...texts]) db.exec(text);
    const promised = texts.map((text) => Number(/^-- (\d+) keys\./m.exec(text)?.[1]));
    const count = db.prepare('SELECT count(*) AS n FROM password_blocklist').get()?.['n'];
    expect(count).toBe(46_483);
    expect(promised.reduce((sum, n) => sum + n, 0)).toBe(46_483);
    const find = db.prepare('SELECT 1 AS found FROM password_blocklist WHERE hash = ?');
    expect(find.get(await blocklistKey('Password123'))).toBeDefined();
    expect(find.get(await blocklistKey('a long synthetic phrase nobody uses'))).toBeUndefined();
  });
});
