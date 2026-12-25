// The error alert (T0.8e, D-109, maintainer's answers 11 and 12): server errors at the threshold raise
// one notice a day with the web app's count as detail; an unreadable count is itself a notice, except
// on a developer's machine. Each test works in its own later day: the audit log is append-only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../../platform/db/sql.ts';
import {
  type AnalyticsReader,
  AnalyticsUnavailableError,
} from '../../platform/observability/analytics-reader.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { testConfig } from '../../testing/deps.ts';
import { jobScope } from '../../testing/job-scope.ts';
import { COMPONENT_IDS } from '../audit/index.ts';
import { createAlertJob, ERROR_THRESHOLD, errorDataset, WINDOW_MINUTES } from './service/alert.ts';

const fx = createFixture();
const DAY = 24 * 60 * 60 * 1000;
let day = Date.UTC(2032, 0, 1);
const nextDay = (): number => {
  day += 10 * DAY;
  return day;
};

const Row = z.object({ action: z.string(), subject_id: z.string(), details: z.string() });
const noticesFrom = (since: number) =>
  fx.db.all(
    sql`SELECT action, subject_id, details FROM audit_log
        WHERE action LIKE 'service.%' AND occurred_at >= ${since} ORDER BY id`,
    Row,
  );

function reader(...answers: (readonly unknown[] | Error)[]): AnalyticsReader & { sql: string[] } {
  const queries: string[] = [];
  return {
    sql: queries,
    async query(text) {
      queries.push(text);
      const answer = answers.shift() ?? new AnalyticsUnavailableError('no more answers');
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

async function run(source: AnalyticsReader | null, now: number, environment = 'production') {
  const job = createAlertJob(
    { db: fx.db, config: testConfig({ environment: environment as 'production' }) },
    source,
  );
  const t = jobScope();
  await job.run(t.scope, now);
  return t.events();
}

describe('the error alert job', () => {
  it('runs every five minutes, and not while closed', () => {
    const job = createAlertJob({ db: fx.db, config: testConfig() }, null);
    expect(job).toMatchObject({
      name: 'observability.alert',
      schedule: '*/5 * * * *',
      runsWhenClosed: false,
    });
  });

  it("asks for the last hour's counts by source from its environment's dataset", async () => {
    const source = reader([]);
    await run(source, nextDay());
    expect(source.sql).toEqual([
      `SELECT blob1 AS source, SUM(_sample_interval) AS n FROM ${errorDataset('production')} ` +
        `WHERE timestamp > NOW() - INTERVAL '${WINDOW_MINUTES}' MINUTE GROUP BY source`,
    ]);
    expect(errorDataset('staging')).toBe('dar_alwaqar_staging_errors');
  });

  it('is silent below the threshold, whatever the web app sends', async () => {
    const now = nextDay();
    const events = await run(
      reader([
        { source: 'api', n: ERROR_THRESHOLD - 2 },
        { source: 'job', n: '1' },
        { source: 'browser', n: '5000' },
      ]),
      now,
    );
    expect(events).toEqual([]);
    expect(await noticesFrom(now)).toEqual([]);
  });

  it('raises one notice a day at the threshold, with the web count as detail', async () => {
    const now = nextDay();
    const answer = [
      { source: 'api', n: '7' },
      { source: 'job', n: 3 },
      { source: 'browser', n: '41' },
    ];
    const events = await run(reader(answer), now);
    expect(events).toEqual([
      expect.objectContaining({ event: 'errors.burst', level: 'warn', server: 10, app: 41 }),
    ]);
    await run(reader(answer), now + 5 * 60 * 1000);
    expect(await noticesFrom(now)).toEqual([
      {
        action: 'service.errors',
        subject_id: COMPONENT_IDS.server,
        details: '{"errors":10,"appErrors":41,"windowMinutes":60}',
      },
    ]);
  });

  it('retries a failed read once, then notices that alerting is broken', async () => {
    const now = nextDay();
    const retried = reader(new AnalyticsUnavailableError('503'), [{ source: 'api', n: 1 }]);
    expect(await run(retried, now)).toEqual([]);
    expect(retried.sql).toHaveLength(2);

    const failing = reader(
      new AnalyticsUnavailableError('503'),
      new AnalyticsUnavailableError('503'),
    );
    expect(await run(failing, now + 1)).toEqual([
      expect.objectContaining({ event: 'errors.unreadable', reason: 'failed', level: 'warn' }),
    ]);
    expect(await noticesFrom(now)).toEqual([
      {
        action: 'service.alert',
        subject_id: COMPONENT_IDS.alerting,
        details: '{"kind":"alerting"}',
      },
    ]);
  });

  it('treats an answer of the wrong shape as a failed read', async () => {
    const now = nextDay();
    const events = await run(reader([{ source: 'api', n: -1 }], [{ source: 'api' }]), now);
    expect(events).toEqual([
      expect.objectContaining({ event: 'errors.unreadable', reason: 'failed' }),
    ]);
  });

  it('notices a missing token outside development, once a day', async () => {
    const now = nextDay();
    expect(await run(null, now)).toEqual([
      expect.objectContaining({ event: 'errors.unreadable', reason: 'unset' }),
    ]);
    await run(null, now + 1);
    expect(await noticesFrom(now)).toHaveLength(1);
  });

  it('is silent without a token on a developer machine', async () => {
    const now = nextDay();
    expect(await run(null, now, 'development')).toEqual([]);
    expect(await noticesFrom(now)).toEqual([]);
  });
});
