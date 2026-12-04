import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../app.ts';
import { NO_DB_DEPS } from '../../testing/deps.ts';
import { SECRET_MARKER } from '../../testing/test-modules.ts';
import type { ApiModule } from '../http/types.ts';
import { requireD1 } from './binding.ts';
import { createDatabase, RowShapeError } from './database.ts';
import { type SqlStatement, sql } from './sql.ts';

const db = createDatabase(requireD1(env, 'DB'));
const Row = z.object({ id: z.string(), qty: z.number().int() });

beforeAll(async () => {
  await db.run(
    sql`CREATE TABLE items (id TEXT PRIMARY KEY, qty INTEGER NOT NULL CHECK (qty >= 0))`,
  );
});

// Tests share the file's database, so each one uses its own rows and never depends on order.
describe('createDatabase', () => {
  it('runs statements and parses rows', async () => {
    expect(await db.run(sql`INSERT INTO items (id, qty) VALUES (${'a'}, ${1})`)).toBe(1);
    await db.run(sql`INSERT INTO items (id, qty) VALUES (${'b'}, ${2})`);
    expect(
      await db.all(
        sql`SELECT id, qty FROM items WHERE id IN ${sql.list(['a', 'b'])} ORDER BY id`,
        Row,
      ),
    ).toEqual([
      { id: 'a', qty: 1 },
      { id: 'b', qty: 2 },
    ]);
    expect(await db.first(sql`SELECT id, qty FROM items WHERE id = ${'b'}`, Row)).toEqual({
      id: 'b',
      qty: 2,
    });
    expect(await db.first(sql`SELECT id, qty FROM items WHERE id = ${'none'}`, Row)).toBeNull();
  });

  it('refuses a forged statement at runtime, so raw SQL never reaches D1', async () => {
    const forged = { text: 'DROP TABLE items', params: [] } as unknown as SqlStatement;
    await expect(db.run(forged)).rejects.toThrow('Not a sql statement.');
    await expect(db.commit([forged])).rejects.toThrow('Not a sql statement.');
    expect(await db.all(sql`SELECT id, qty FROM items WHERE id = ${'none'}`, Row)).toEqual([]);
  });

  it('stores injection attempts as data', async () => {
    const hostile = "x'); DROP TABLE items; --";
    await db.run(sql`INSERT INTO items (id, qty) VALUES (${hostile}, ${0})`);
    expect(await db.first(sql`SELECT id, qty FROM items WHERE id = ${hostile}`, Row)).toEqual({
      id: hostile,
      qty: 0,
    });
    expect(await db.all(sql`SELECT id, qty FROM items`, Row)).not.toHaveLength(0);
  });

  it('commits a batch atomically: one failure rolls back every statement', async () => {
    await expect(
      db.commit([
        sql`INSERT INTO items (id, qty) VALUES (${'c'}, ${3})`,
        sql`INSERT INTO items (id, qty) VALUES (${'d'}, ${-1})`,
      ]),
    ).rejects.toThrow();
    expect(await db.first(sql`SELECT id, qty FROM items WHERE id = ${'c'}`, Row)).toBeNull();
    await db.commit([
      sql`INSERT INTO items (id, qty) VALUES (${'c'}, ${3})`,
      sql`UPDATE items SET qty = ${4} WHERE id = ${'c'}`,
    ]);
    expect(await db.first(sql`SELECT id, qty FROM items WHERE id = ${'c'}`, Row)).toEqual({
      id: 'c',
      qty: 4,
    });
    await db.commit([]);
  });

  it('rejects rows of the wrong shape with paths and codes only, never values', async () => {
    await db.run(sql`INSERT INTO items (id, qty) VALUES (${SECRET_MARKER}, ${5})`);
    const Wrong = z.object({ id: z.number(), qty: z.number() });
    const failure = db.first(sql`SELECT id, qty FROM items WHERE qty = ${5}`, Wrong);
    await expect(failure).rejects.toBeInstanceOf(RowShapeError);
    await expect(failure).rejects.toThrow('Unexpected row shape: id (invalid_type)');
    await expect(failure).rejects.not.toThrow(SECRET_MARKER);
    await expect(db.all(sql`SELECT 1 AS n`, z.number())).rejects.toThrow('(row) (invalid_type)');
  });
});

describe('database failures inside a request (D-060)', () => {
  const lines: string[] = [];
  const failing: ApiModule = {
    name: 'db-failure',
    register(app, deps) {
      app.get('/api/test/db-failure', async (c) => {
        // A CHECK failure whose statement carries the marker: the D1 message must never escape.
        await deps.db.run(sql`INSERT INTO items (id, qty) VALUES (${SECRET_MARKER}, ${-9})`);
        return c.text('unreachable');
      });
    },
  };
  const app = createApp(
    { ...NO_DB_DEPS, db },
    { extraModules: [failing], logSink: (_level, line) => lines.push(line) },
  );

  it('answers a generic 500 and logs neither the SQL message nor the values', async () => {
    const res = await app.request('https://api.test/api/test/db-failure');
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain('"code":"internal_error"');
    expect(body).not.toContain(SECRET_MARKER);
    expect(body).not.toContain('CHECK');
    const logged = lines.join('\n');
    expect(logged).toContain('"event":"request_failed"');
    expect(logged).not.toContain(SECRET_MARKER);
    expect(logged).not.toContain('CHECK constraint');
  });
});
