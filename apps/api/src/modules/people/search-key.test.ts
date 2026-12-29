// The computed column `people.search_key` (T1.3a) against the folding of what an admin types: both must
// agree on every letter, or a search would miss a name that is there. Synthetic text only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../../platform/db/sql.ts';
import { sharedDb } from '../../testing/accounts-fixture.workerd.ts';
import { foldForSearch } from './model.ts';
import { createPerson, getPersonSummary } from './service/create.ts';

const Key = z.object({ key: z.string().nullable() });
const keyOf = async (id: string) =>
  (await sharedDb.first(sql`SELECT search_key AS key FROM people WHERE id = ${id}`, Key))?.key;

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => String.fromCodePoint(from + index)).join('');

describe('the search key', () => {
  it.each([
    ['the Arabic block', range(0x0621, 0x065f)],
    ['the small alef and alef wasla', range(0x066e, 0x06d3)],
    ['Latin letters, digits and signs', range(0x20, 0x7e)],
    ['accented Latin letters', 'ÀÉÎõÜ'],
  ])('is folded the same way in the database and in the code: %s', async (_name, text) => {
    const id = await createPerson({ db: sharedDb }, { fullName: `x${text}x`, gender: 'male' });
    // Compared with the name as stored, which is in one form (NFC, single spaces).
    const stored = (await getPersonSummary({ db: sharedDb }, id))?.fullName ?? '';
    expect(await keyOf(id)).toBe(foldForSearch(stored));
  });

  it('is one for the two ways Unicode writes a hamza', async () => {
    const [composed, separate] = ['\u0631\u0624\u0649', '\u0631\u0648\u0654\u0649'];
    const id = await createPerson({ db: sharedDb }, { fullName: separate, gender: 'female' });
    expect(await keyOf(id)).toBe(foldForSearch(composed));
    expect(foldForSearch(separate)).toBe(foldForSearch(composed));
  });

  it('finds the common spellings of one name', () => {
    expect(new Set(['أَحْمَد', 'احمد', 'إحمد', 'آحمـد'].map(foldForSearch)).size).toBe(1);
    expect(foldForSearch('فاطمة')).toBe(foldForSearch('فاطمه'));
    expect(foldForSearch('مصطفى')).toBe(foldForSearch('مصطفي'));
  });

  it('empties with the name', async () => {
    const id = await createPerson({ db: sharedDb }, { fullName: 'Synthetic', gender: 'male' });
    await sharedDb.run(
      sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
          WHERE id = ${id}`,
    );
    expect(await keyOf(id)).toBeNull();
  });
});
