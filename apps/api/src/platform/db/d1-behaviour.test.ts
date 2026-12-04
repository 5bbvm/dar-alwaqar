// What the schema relies on from D1 (spike evidence for T0.4, kept as a regression test): foreign
// keys, CHECK constraints, and BEFORE UPDATE/DELETE triggers that make a table append-only.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { requireD1 } from './binding.ts';
import { createDatabase } from './database.ts';
import { sql } from './sql.ts';

const db = createDatabase(requireD1(env, 'DB'));
const binding = env.DB;
if (binding === undefined) throw new Error('The test D1 binding is missing.');
const Count = z.object({ n: z.number() });
const count = async (table: 'pets' | 'log'): Promise<number> => {
  const statements = {
    pets: sql`SELECT count(*) AS n FROM pets`,
    log: sql`SELECT count(*) AS n FROM log`,
  };
  return (await db.first(statements[table], Count))?.n ?? -1;
};

// The same SQL a migration would hold, applied through the test helper the setup file uses.
const FIXTURE = [
  {
    name: '0001_fixture.sql',
    queries: [
      // database.test.ts creates its own `items`: this only works if each file's D1 is isolated.
      'CREATE TABLE items (unrelated TEXT)',
      'CREATE TABLE owners (id TEXT PRIMARY KEY)',
      `CREATE TABLE pets (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES owners (id) ON DELETE RESTRICT,
        kind TEXT NOT NULL CHECK (kind IN ('cat', 'dog'))
      )`,
      `CREATE TABLE tags (
        pet_id TEXT NOT NULL REFERENCES pets (id) ON DELETE CASCADE,
        tag TEXT NOT NULL
      )`,
      'CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, entry TEXT NOT NULL)',
      `CREATE TRIGGER log_no_update BEFORE UPDATE ON log
       BEGIN SELECT RAISE(ABORT, 'log is append-only'); END`,
      `CREATE TRIGGER log_no_delete BEFORE DELETE ON log
       BEGIN SELECT RAISE(ABORT, 'log is append-only'); END`,
    ],
  },
];

beforeAll(async () => {
  await applyD1Migrations(binding, FIXTURE, 'fixture_migrations');
});

describe('migrations through the test helper', () => {
  it('records state and is idempotent', async () => {
    await applyD1Migrations(binding, FIXTURE, 'fixture_migrations');
    const Applied = z.object({ name: z.string() });
    expect(await db.all(sql`SELECT name FROM fixture_migrations`, Applied)).toEqual([
      { name: '0001_fixture.sql' },
    ]);
  });
});

describe('D1 enforces the constraints the schema relies on', () => {
  it('enforces foreign keys, RESTRICT and CASCADE', async () => {
    await expect(
      db.run(sql`INSERT INTO pets (id, owner_id, kind) VALUES (${'p0'}, ${'nobody'}, ${'cat'})`),
    ).rejects.toThrow(/FOREIGN KEY/);
    await db.commit([
      sql`INSERT INTO owners (id) VALUES (${'o1'})`,
      sql`INSERT INTO pets (id, owner_id, kind) VALUES (${'p1'}, ${'o1'}, ${'dog'})`,
      sql`INSERT INTO tags (pet_id, tag) VALUES (${'p1'}, ${'good'})`,
    ]);
    await expect(db.run(sql`DELETE FROM owners WHERE id = ${'o1'}`)).rejects.toThrow(/FOREIGN KEY/);
    await db.run(sql`DELETE FROM pets WHERE id = ${'p1'}`);
    const Tags = z.object({ n: z.number() });
    expect(await db.first(sql`SELECT count(*) AS n FROM tags`, Tags)).toEqual({ n: 0 });
  });

  it('enforces CHECK constraints', async () => {
    await db.run(sql`INSERT INTO owners (id) VALUES (${'o2'})`);
    await expect(
      db.run(sql`INSERT INTO pets (id, owner_id, kind) VALUES (${'p2'}, ${'o2'}, ${'fish'})`),
    ).rejects.toThrow(/CHECK/);
    expect(await count('pets')).toBe(0);
  });

  it('blocks UPDATE and DELETE through triggers, and rolls back the whole batch', async () => {
    await db.run(sql`INSERT INTO log (entry) VALUES (${'first'})`);
    await expect(db.run(sql`UPDATE log SET entry = ${'changed'}`)).rejects.toThrow(
      /log is append-only/,
    );
    await expect(db.run(sql`DELETE FROM log`)).rejects.toThrow(/log is append-only/);
    await expect(
      db.commit([sql`INSERT INTO log (entry) VALUES (${'second'})`, sql`DELETE FROM log`]),
    ).rejects.toThrow(/log is append-only/);
    expect(await count('log')).toBe(1);
  });
});
