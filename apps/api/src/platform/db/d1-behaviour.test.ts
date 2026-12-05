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
      // Own tables for the batch rollback tests: the tests above count rows in pets and tags.
      'CREATE TABLE b_owners (id TEXT PRIMARY KEY)',
      'CREATE TABLE b_pets (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES b_owners (id), kind TEXT NOT NULL)',
      'CREATE TABLE b_tags (pet_id TEXT NOT NULL REFERENCES b_pets (id) ON DELETE CASCADE, tag TEXT NOT NULL)',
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

// The erasure contract (T0.6) relies on this: one statement that cannot be written (a NOT NULL
// failure whose value is a subselect) aborts the Worker binding's own `batch()`, and every earlier
// statement in that batch is rolled back. The raw binding is used, not `commit`, to prove the binding.
describe('the D1 batch binding rolls back the whole batch on a NOT NULL failure', () => {
  const Present = z.object({ n: z.number() });
  const insertPet = (id: string, ownerLookup: string) =>
    binding
      .prepare(
        'INSERT INTO b_pets (id, owner_id, kind) VALUES (?, (SELECT id FROM b_owners WHERE id = ?), ?)',
      )
      .bind(id, ownerLookup, 'cat');

  it('commits every statement when the last one is valid (positive control)', async () => {
    await db.run(sql`INSERT INTO b_owners (id) VALUES (${'b-ok'})`);
    await binding.batch([
      binding.prepare('DELETE FROM b_tags WHERE tag = ?').bind('nothing-to-delete'),
      binding.prepare('INSERT INTO b_owners (id) VALUES (?)').bind('b-ok-2'),
      insertPet('b-pet-ok', 'b-ok'),
    ]);
    expect(
      await db.first(sql`SELECT count(*) AS n FROM b_pets WHERE id = ${'b-pet-ok'}`, Present),
    ).toEqual({ n: 1 });
    expect(
      await db.first(sql`SELECT count(*) AS n FROM b_owners WHERE id = ${'b-ok-2'}`, Present),
    ).toEqual({ n: 1 });
  });

  it('rolls back every earlier statement when the last one fails NOT NULL', async () => {
    await db.commit([
      sql`INSERT INTO b_owners (id) VALUES (${'b-keep'})`,
      sql`INSERT INTO b_pets (id, owner_id, kind) VALUES (${'b-pet-keep'}, ${'b-keep'}, ${'dog'})`,
      sql`INSERT INTO b_tags (pet_id, tag) VALUES (${'b-pet-keep'}, ${'keep-tag'})`,
    ]);
    await expect(
      binding.batch([
        binding.prepare('DELETE FROM b_tags WHERE pet_id = ?').bind('b-pet-keep'),
        binding.prepare('DELETE FROM b_pets WHERE id = ?').bind('b-pet-keep'),
        binding.prepare('INSERT INTO b_owners (id) VALUES (?)').bind('b-never'),
        insertPet('b-pet-never', 'no-such-owner'),
      ]),
    ).rejects.toThrow(/NOT NULL/);
    expect(
      await db.first(sql`SELECT count(*) AS n FROM b_tags WHERE pet_id = ${'b-pet-keep'}`, Present),
    ).toEqual({ n: 1 });
    expect(
      await db.first(sql`SELECT count(*) AS n FROM b_pets WHERE id = ${'b-pet-keep'}`, Present),
    ).toEqual({ n: 1 });
    expect(
      await db.first(sql`SELECT count(*) AS n FROM b_owners WHERE id = ${'b-never'}`, Present),
    ).toEqual({ n: 0 });
  });
});
