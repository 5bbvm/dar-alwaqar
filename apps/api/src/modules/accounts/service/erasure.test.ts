// The accounts erasure participant (D-089): every person-keyed statement is emitted even when no
// account was found at read time, so an account created between the read and the commit is still
// erased. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../../../platform/db/sql.ts';
import { createFixture, sharedDb } from '../../../testing/accounts-fixture.workerd.ts';
import { createAccountsErasure } from './erasure.ts';

const fx = createFixture();
const count = async (query: ReturnType<typeof sql>): Promise<number> =>
  (await sharedDb.first(query, z.object({ n: z.number() })))?.n ?? -1;

describe('the accounts erasure participant', () => {
  it('emits the throttle-row deletion only when it found the code', async () => {
    const account = await fx.account();
    const participant = createAccountsErasure({ db: sharedDb, config: fx.config });
    expect(await participant.hardDelete(account.personId)).toHaveLength(5);
    expect(await participant.anonymise('f'.repeat(32))).toHaveLength(4);
  });

  it('erases an account that did not exist when the participant read, but does at commit', async () => {
    const account = await fx.account();
    const code = await sharedDb.first(
      sql`SELECT login_code FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ login_code: z.string() }),
    );
    // The read sees no account (it is created between the read and the commit).
    const blindRead = createAccountsErasure({
      db: { ...sharedDb, first: async () => null },
      config: fx.config,
    });
    await sharedDb.commit(await blindRead.anonymise(account.personId));

    for (const query of [
      sql`SELECT count(*) AS n FROM accounts WHERE person_id = ${account.personId}`,
      sql`SELECT count(*) AS n FROM account_roles WHERE person_id = ${account.personId}`,
      sql`SELECT count(*) AS n FROM sessions WHERE person_id = ${account.personId}`,
    ]) {
      expect(await count(query)).toBe(0);
    }
    expect(
      await count(
        sql`SELECT count(*) AS n FROM retired_login_codes WHERE code = ${code?.login_code ?? ''}`,
      ),
    ).toBe(1);
  });
});
