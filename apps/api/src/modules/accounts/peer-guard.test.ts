// The guard behind a peer MFA reset (T0.5b, D-096), in workerd: the subselect names the target only
// while the target is another active admin AND the caller is still an active admin holding the
// presented session. Any other state is NULL, which aborts the reset's batch. The mfa module's route
// tests cover the target half; this covers the caller half, which a request can only reach in a race
// (the session check refuses a disabled caller or an ended session first). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession } from '../../testing/harness.ts';
import { activeAdminPeerSubject } from './service/sessions.ts';

const fx = createFixture();
const SubjectRow = z.object({ id: z.string().nullable() });

interface Caller {
  readonly personId: string;
  readonly sessionKey: string;
}

async function adminWithSession(): Promise<Caller> {
  const account = await fx.account({ roles: ['admin'] });
  const token = await seedSession(fx.db, { personId: account.personId, role: 'admin' });
  return { personId: account.personId, sessionKey: await sha256Hex(token) };
}

async function subject(targetId: string, caller: Caller): Promise<string | null> {
  const statement = activeAdminPeerSubject(fx, targetId, caller);
  return (await fx.db.first(sql`SELECT ${statement} AS id`, SubjectRow))?.id ?? null;
}

describe('the peer reset guard (caller half)', () => {
  it('names the target for an active admin caller holding the presented session', async () => {
    const [caller, target] = [await adminWithSession(), await adminWithSession()];
    expect(await subject(target.personId, caller)).toBe(target.personId);
  });

  it('is NULL once the caller is disabled', async () => {
    const [caller, target] = [await adminWithSession(), await adminWithSession()];
    await fx.db.run(
      sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${caller.personId}`,
    );
    expect(await subject(target.personId, caller)).toBeNull();
  });

  it('is NULL once the caller lost the admin role', async () => {
    const [caller, target] = [await adminWithSession(), await adminWithSession()];
    await fx.db.commit([
      sql`INSERT INTO account_roles (person_id, role) VALUES (${caller.personId}, 'teacher')`,
      sql`DELETE FROM account_roles WHERE person_id = ${caller.personId} AND role = 'admin'`,
    ]);
    expect(await subject(target.personId, caller)).toBeNull();
  });

  it("is NULL once the caller's session ended, or for another person's session", async () => {
    const [caller, target] = [await adminWithSession(), await adminWithSession()];
    // The target's session presented as the caller's: not the caller's own.
    expect(
      await subject(target.personId, { personId: caller.personId, sessionKey: target.sessionKey }),
    ).toBeNull();
    await fx.db.run(sql`DELETE FROM sessions WHERE id_hash = ${caller.sessionKey}`);
    expect(await subject(target.personId, caller)).toBeNull();
  });
});
