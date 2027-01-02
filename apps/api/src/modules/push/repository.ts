// The phones' persistence (T3.2): `push_subscriptions` and `push_outbox`.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';

export type BatchStatement = SqlStatement;

const ClaimedPhone = z.object({
  id: z.string(),
  endpoint: z.string(),
  failures: z.number().int(),
});
export type ClaimedPhone = z.infer<typeof ClaimedPhone>;

const Holder = z.object({ personId: z.string() });

export interface Phone {
  readonly id: string;
  readonly personId: string;
  readonly endpoint: string;
  readonly keyId: string;
}

export function createPushRepository(db: Database) {
  return {
    /** The phone is this person's from now on; what waited for anyone else on it is gone. `live`: still signed in. */
    register: (phone: Phone, live: SqlStatement, limit: number, now: number): SqlStatement[] => [
      sql`DELETE FROM push_subscriptions
          WHERE endpoint = ${phone.endpoint} AND person_id <> ${phone.personId} AND ${live}`,
      sql`INSERT INTO push_subscriptions (id, person_id, endpoint, vapid_key_id, registered_at)
          SELECT ${phone.id}, ${phone.personId}, ${phone.endpoint}, ${phone.keyId}, ${now}
          WHERE ${live}
          ON CONFLICT (endpoint) DO UPDATE SET
            vapid_key_id = excluded.vapid_key_id, registered_at = excluded.registered_at`,
      sql`DELETE FROM push_subscriptions WHERE person_id = ${phone.personId} AND id NOT IN (
            SELECT id FROM push_subscriptions WHERE person_id = ${phone.personId}
            ORDER BY registered_at DESC, id LIMIT ${limit}
          )`,
    ],

    remove: (personId: string, endpoint: string): SqlStatement =>
      sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND person_id = ${personId}`,

    removeAllOf: (personId: string): SqlStatement =>
      sql`DELETE FROM push_subscriptions WHERE person_id = ${personId}`,

    /** `told`: (person, time) of every notice. One at a time that is being sent already is sent once more. */
    arm: (told: SqlStatement): SqlStatement =>
      sql`WITH told (person_id, due) AS (${told})
          INSERT INTO push_outbox (subscription_id, not_before)
          SELECT DISTINCT phone.id, told.due FROM told
          JOIN push_subscriptions AS phone ON phone.person_id = told.person_id
          WHERE true
          ON CONFLICT (subscription_id, not_before) DO UPDATE SET claim = NULL, claimed_until = NULL`,

    /** Takes everything that is due for at most `limit` phones, those who waited longest first. */
    claim: (
      { claim, until }: { readonly claim: string; readonly until: number },
      keyId: string,
      { now, since }: { readonly now: number; readonly since: number },
      limit: number,
    ): SqlStatement =>
      sql`UPDATE push_outbox SET claim = ${claim}, claimed_until = ${until}
          WHERE not_before <= ${now} AND subscription_id IN (
            SELECT due.subscription_id FROM push_outbox AS due
            JOIN push_subscriptions AS phone ON phone.id = due.subscription_id
            WHERE due.not_before > ${since} AND due.not_before <= ${now}
              AND (due.claimed_until IS NULL OR due.claimed_until <= ${now})
              AND phone.vapid_key_id = ${keyId} AND phone.blocked_until <= ${now}
            GROUP BY due.subscription_id ORDER BY min(due.not_before), due.subscription_id
            LIMIT ${limit}
          ) AND (claimed_until IS NULL OR claimed_until <= ${now})`,

    claimed: (claim: string): Promise<ClaimedPhone[]> =>
      db.all(
        sql`SELECT id, endpoint, failures FROM push_subscriptions
            WHERE id IN (SELECT subscription_id FROM push_outbox WHERE claim = ${claim})`,
        ClaimedPhone,
      ),

    sent: (id: string, claim: string, now: number): SqlStatement[] => [
      sql`DELETE FROM push_outbox WHERE subscription_id = ${id} AND claim = ${claim}`,
      sql`UPDATE push_subscriptions SET last_sent_at = ${now}, failures = 0, blocked_until = 0
          WHERE id = ${id}`,
    ],

    failed: (id: string, claim: string, failures: number, until: number): SqlStatement[] => [
      sql`UPDATE push_outbox SET claim = NULL, claimed_until = NULL
          WHERE subscription_id = ${id} AND claim = ${claim}`,
      sql`UPDATE push_subscriptions SET failures = ${failures}, blocked_until = ${until}
          WHERE id = ${id}`,
    ],

    /** Who has a phone that this key reaches. */
    holders: (keyId: string): Promise<{ readonly personId: string }[]> =>
      db.all(
        sql`SELECT DISTINCT person_id AS personId FROM push_subscriptions WHERE vapid_key_id = ${keyId}`,
        Holder,
      ),

    gone: (id: string): SqlStatement => sql`DELETE FROM push_subscriptions WHERE id = ${id}`,

    expire: (since: number): SqlStatement =>
      sql`DELETE FROM push_outbox WHERE not_before <= ${since}`,

    commit: (statements: readonly SqlStatement[]): Promise<readonly number[]> =>
      db.commit(statements),
  };
}
