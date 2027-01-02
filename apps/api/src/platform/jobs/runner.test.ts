import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createJobs } from '../../app.ts';
import { NO_DB_DEPS } from '../../testing/deps.ts';
import { requireObjectStore } from '../storage/binding.ts';
import type { ScheduledJob } from './job.ts';
import { createJobRunner } from './runner.ts';
import { DAILY, SCHEDULES } from './schedules.ts';

const SECRET = 'S3CRET-message';

function setup(serviceMode: 'open' | 'closed' = 'open') {
  const ran: string[] = [];
  const traces: string[] = [];
  const lines: string[] = [];
  const counted: string[] = [];
  const job = (name: string, options: Partial<ScheduledJob> = {}): ScheduledJob => ({
    name,
    schedule: DAILY,
    runsWhenClosed: false,
    run: async (scope) => {
      ran.push(name);
      traces.push(scope.trace.requestId);
    },
    ...options,
  });
  const run = (jobs: readonly ScheduledJob[], cron: string = DAILY) =>
    createJobRunner(jobs, {
      serviceMode,
      sink: (_level, line) => lines.push(line),
      errors: { count: (source, kind) => counted.push(`${source}:${kind}`) },
    })({ cron });
  const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { ran, traces, lines, counted, job, run, events };
}

describe('the job runner', () => {
  it('runs the jobs of the schedule in order, each with its own cron trace and one line', async () => {
    const { ran, traces, job, run, events } = setup();
    await run([job('first'), job('second')]);
    expect(ran).toEqual(['first', 'second']);
    expect(new Set(traces).size).toBe(2);
    expect(events()).toEqual([
      expect.objectContaining({ event: 'job.completed', job: 'first', requestId: traces[0] }),
      expect.objectContaining({ event: 'job.completed', job: 'second', origin: 'cron' }),
    ]);
  });

  it('goes on after a failure, logs no message, counts it, and reports the run as failed', async () => {
    const { ran, lines, counted, job, run, events } = setup();
    const broken = job('broken', {
      run: async () => {
        throw new TypeError(SECRET);
      },
    });
    await expect(run([broken, job('next')])).rejects.toThrow('A scheduled job failed.');
    expect(ran).toEqual(['next']);
    expect(events()[0]).toMatchObject({
      level: 'error',
      event: 'job.failed',
      job: 'broken',
      errorName: 'TypeError',
    });
    expect(lines.join()).not.toContain(SECRET);
    expect(counted).toEqual(['job:job_failed']);
  });

  it("gives every job the trigger's scheduled time, so daily runs are a day apart (D-109)", async () => {
    const times: number[] = [];
    const due = Date.UTC(2020, 0, 1, 0, 30);
    const timed = (name: string): ScheduledJob => ({
      name,
      schedule: DAILY,
      runsWhenClosed: false,
      run: async (_scope, now) => {
        times.push(now);
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
    });
    const runner = createJobRunner([timed('a'), timed('b')], {
      serviceMode: 'open',
      sink: () => {},
    });
    await runner({ cron: DAILY, scheduledTime: due });
    await runner({ cron: DAILY });
    expect(times.slice(0, 2)).toEqual([due, due]);
    expect(times[2]).toBeGreaterThan(Date.UTC(2026, 0, 1));
  });

  it('counts nothing for a run that succeeded', async () => {
    const { counted, job, run } = setup();
    await run([job('fine')]);
    expect(counted).toEqual([]);
  });

  it('runs only the jobs that allow it while the service is closed', async () => {
    const { ran, job, run, events } = setup('closed');
    await run([job('reader'), job('repair', { runsWhenClosed: true })]);
    expect(ran).toEqual(['repair']);
    expect(events()[0]).toMatchObject({ event: 'job.skipped', job: 'reader', reason: 'closed' });
  });

  it('refuses a schedule no job runs on', async () => {
    const { job, run, events, counted } = setup();
    await expect(run([job('a')], '* * * * *')).rejects.toThrow('No job runs on this schedule.');
    expect(counted).toEqual(['job:unknown_schedule']);
    expect(events()).toEqual([
      expect.objectContaining({ level: 'error', event: 'job.unknown_schedule' }),
    ]);
  });
});

describe("the Worker's jobs", () => {
  const jobs = createJobs(NO_DB_DEPS, requireObjectStore(env, 'ERASURE_LEDGER'), null);

  it('use every schedule, and have distinct names', () => {
    expect([...new Set(jobs.map((job) => job.schedule))].sort()).toEqual([...SCHEDULES].sort());
    expect(new Set(jobs.map((job) => job.name)).size).toBe(jobs.length);
  });

  it('list the alert job last, so it reads the counts after the others ran', () => {
    expect(jobs.map((job) => job.name)).toEqual([
      'erasure.ledger',
      'erasure.requests',
      'restore.access',
      'backup.freshness',
      'audit.digest_check',
      'push.deliver',
      'evaluation.reseal',
      'accounts.cleanup',
      'notifications.cleanup',
      'observability.alert',
    ]);
  });

  it('run while closed only if listed here', () => {
    expect(jobs.filter((job) => job.runsWhenClosed).map((job) => job.name)).toEqual([
      'erasure.ledger',
      'erasure.requests',
      'restore.access',
    ]);
  });
});
