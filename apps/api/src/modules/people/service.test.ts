import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { requireD1 } from '../../platform/db/binding.ts';
import { createDatabase } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createPerson, getPersonSummary } from './index.ts';

const db = createDatabase(requireD1(env, 'DB'));

describe('people service', () => {
  it('creates an active person and reads their summary', async () => {
    const id = await createPerson({ db }, { fullName: '  Synthetic Learner  ', gender: 'female' });
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await getPersonSummary({ db }, id)).toEqual({
      id,
      fullName: 'Synthetic Learner',
      gender: 'female',
      status: 'active',
    });
  });

  it('returns null for a person that does not exist', async () => {
    expect(await getPersonSummary({ db }, 'f'.repeat(32))).toBeNull();
  });

  it.each([
    ['an empty name', { fullName: '   ', gender: 'male' }],
    ['a name with a control character', { fullName: 'Bad\u0000Name', gender: 'male' }],
    ['a name over 200 characters', { fullName: 'x'.repeat(201), gender: 'male' }],
    ['no gender', { fullName: 'Synthetic Learner' }],
    ['an unknown gender', { fullName: 'Synthetic Learner', gender: 'other' }],
  ])('refuses %s: name and gender are required', async (_label, input) => {
    // @ts-expect-error The point is that invalid input is refused at runtime too.
    await expect(createPerson({ db }, input)).rejects.toThrow();
  });

  it('reads an erased person as null name and gender with their status', async () => {
    const id = await createPerson({ db }, { fullName: 'Synthetic Learner', gender: 'male' });
    await db.run(
      sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = ${Date.now()} WHERE id = ${id}`,
    );
    expect(await getPersonSummary({ db }, id)).toEqual({
      id,
      fullName: null,
      gender: null,
      status: 'anonymised',
    });
  });

  it('enforces the active-needs-a-name invariant in the database', async () => {
    await expect(
      db.run(
        sql`INSERT INTO people (id, status, created_at, updated_at) VALUES (${'a'.repeat(32)}, 'active', 1, 1)`,
      ),
    ).rejects.toThrow();
    await expect(
      db.run(
        sql`INSERT INTO people (id, status, created_at, updated_at) VALUES (${'b'.repeat(32)}, 'deleted', 1, 1)`,
      ),
    ).rejects.toThrow();
  });
});
