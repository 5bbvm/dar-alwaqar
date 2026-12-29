// The system's own notices (T0.8e, D-109, maintainer's answers 11 and 13): about a component with a
// fixed ID, by nobody, and at most once a day for each action and component, so one never hides
// another. Each test works in its own later day, because the audit log is append-only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { jobScope } from '../../testing/job-scope.ts';
import {
  ALERT_KINDS,
  COMPONENT_IDS,
  SETTINGS_SUBJECT_ID,
  SYSTEM_NOTICE_DEDUP_MS,
} from './model/actions.ts';
import { systemNotice } from './service/notices.ts';

const fx = createFixture();
const DAY = 24 * 60 * 60 * 1000;
let day = Date.UTC(2031, 0, 1);
const nextDay = (): number => {
  day += 10 * DAY;
  return day;
};

const Row = z.object({
  action: z.string(),
  actor_id: z.string().nullable(),
  subject_type: z.string(),
  subject_id: z.string(),
  details: z.string(),
});
const entriesFrom = (since: number) =>
  fx.db.all(
    sql`SELECT action, actor_id, subject_type, subject_id, details FROM audit_log
        WHERE action LIKE 'service.%' AND occurred_at >= ${since} ORDER BY id`,
    Row,
  );

describe('the component IDs', () => {
  it('are the first 128 bits of the SHA-256 of "component:<name>"', async () => {
    for (const [name, id] of Object.entries(COMPONENT_IDS)) {
      expect(id, name).toBe((await sha256Hex(`component:${name}`)).slice(0, 32));
    }
  });

  it('and so is the settings’ own ID, over "settings:center"', async () => {
    expect(SETTINGS_SUBJECT_ID).toBe((await sha256Hex('settings:center')).slice(0, 32));
  });

  it('give every alert kind a component of its own', () => {
    const components = Object.values(ALERT_KINDS);
    expect(new Set(components).size).toBe(components.length);
    for (const component of components) expect(Object.keys(COMPONENT_IDS)).toContain(component);
  });
});

describe('systemNotice', () => {
  const { scope } = jobScope();

  it('writes an entry by nobody, about the component', async () => {
    const now = nextDay();
    await fx.db.commit([
      systemNotice(scope, { action: 'service.alert', kind: 'backup_missing' }, now),
    ]);
    expect(await entriesFrom(now)).toEqual([
      {
        action: 'service.alert',
        actor_id: null,
        subject_type: 'component',
        subject_id: COMPONENT_IDS.backup,
        details: '{"kind":"backup_missing"}',
      },
    ]);
  });

  it('writes one a day for each action and component', async () => {
    const now = nextDay();
    const alert = (kind: 'alerting' | 'erasure_ledger', at: number) =>
      fx.db.commit([systemNotice(scope, { action: 'service.alert', kind }, at)]);
    const errors = (at: number) =>
      fx.db.commit([
        systemNotice(
          scope,
          { action: 'service.errors', details: { errors: 12, appErrors: 3, windowMinutes: 60 } },
          at,
        ),
      ]);
    await alert('alerting', now);
    await alert('alerting', now + 1);
    await alert('alerting', now + SYSTEM_NOTICE_DEDUP_MS - 1);
    // Another component, and another action, are not held back by it.
    await alert('erasure_ledger', now + 2);
    await errors(now + 3);
    await errors(now + 4);
    expect((await entriesFrom(now)).map(({ subject_id }) => subject_id)).toEqual([
      COMPONENT_IDS.alerting,
      COMPONENT_IDS['erasure-ledger'],
      COMPONENT_IDS.server,
    ]);
    // Exactly a day later, as a daily job at its scheduled time runs, it is written again.
    await alert('alerting', now + SYSTEM_NOTICE_DEDUP_MS);
    expect(await entriesFrom(now)).toHaveLength(4);
  });

  it('writes one when two runs race', async () => {
    const now = nextDay();
    const notice = () =>
      fx.db.commit([systemNotice(scope, { action: 'service.alert', kind: 'audit_digest' }, now)]);
    await Promise.all([notice(), notice(), notice()]);
    expect(await entriesFrom(now)).toHaveLength(1);
  });
});
