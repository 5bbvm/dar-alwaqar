// Startup refusal (D-058): the real Worker entry, bundled and run by wrangler in workerd. With
// invalid configuration or a missing D1 binding the runtime refuses to load it, so no request is
// ever served.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { unstable_startWorker } from 'wrangler';

const entry = fileURLToPath(new URL('./index.ts', import.meta.url));
// Configs live in a temporary folder, so wrangler's local state stays out of the repository.
const NL = String.fromCharCode(10);
const configDir = mkdtempSync(join(tmpdir(), 'dar-alwaqar-startup-'));

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;

const LOCAL_DB = {
  binding: 'DB',
  database_name: 'startup',
  database_id: '00000000-0000-0000-0000-000000000000',
};

const LIMITER = {
  name: 'LOGIN_IP_LIMITER',
  namespace_id: '1001',
  simple: { limit: 60, period: 60 },
};

const REPORT_LIMITER = {
  name: 'REPORT_IP_LIMITER',
  namespace_id: '1004',
  simple: { limit: 30, period: 60 },
};
const ERRORS = { binding: 'ERRORS', dataset: 'startup_errors' };

const LEDGER = { binding: 'ERASURE_LEDGER', bucket_name: 'startup-ledger' };
const BACKUPS = { binding: 'BACKUPS', bucket_name: 'startup-backups' };

/** Valid vars and keys generated for this run (as a var: the test config has no secrets store). */
const validVars = (): Record<string, string> => ({
  ENVIRONMENT: 'production',
  APP_ORIGIN: 'https://app.example.com',
  SERVICE_MODE: 'open',
  AUTH_THROTTLE_KEY: randomBytes(32).toString('base64'),
  MFA_TOTP_KEYS: `t1:${randomBytes(32).toString('base64')}`,
  MFA_RECOVERY_KEYS: `r1:${randomBytes(32).toString('base64')}`,
});

function writeConfig(
  name: string,
  vars: Record<string, string>,
  bindings: {
    readonly db?: boolean;
    readonly limiter?: boolean;
    readonly ledger?: boolean;
    readonly errors?: boolean;
  } = {},
): string {
  const path = join(configDir, `${name}.json`);
  const config = {
    name: `startup-${name}`,
    main: entry,
    compatibility_date: '2026-11-27',
    send_metrics: false,
    vars,
    ...(bindings.db === false ? {} : { d1_databases: [LOCAL_DB] }),
    ...(bindings.limiter === false ? {} : { ratelimits: [LIMITER, REPORT_LIMITER] }),
    ...(bindings.errors === false ? {} : { analytics_engine_datasets: [ERRORS] }),
    ...(bindings.ledger === false ? {} : { r2_buckets: [LEDGER, BACKUPS] }),
  };
  writeFileSync(path, JSON.stringify(config));
  return path;
}

async function start(config: string): Promise<Worker> {
  const worker = await unstable_startWorker({
    config,
    dev: { server: { port: 0 }, inspector: false, logLevel: 'error' },
  });
  await worker.ready;
  return worker;
}

/** wrangler's teardown can stall after a failed start; never let it hang the suite. */
async function dispose(worker: Worker | undefined): Promise<void> {
  if (worker === undefined) return;
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  await Promise.race([worker.dispose().catch(() => undefined), timeout]);
}

/** Collects everything wrangler and the runtime print. */
/** How long a refusal's log line may lag behind the refusal itself (T0.7b, D-103). */
const LOG_WAIT = { timeout: 10_000, interval: 50 };

function captureOutput(): string[] {
  const output: string[] = [];
  const capture = (chunk: unknown): boolean => {
    output.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  vi.spyOn(process.stdout, 'write').mockImplementation(capture);
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map(String).join(' '));
    });
  }
  return output;
}

/**
 * The runtime never loads a refused script, so no response is ever produced: wrangler's dev proxy
 * either fails the request or holds it until the window below ends.
 */
async function outcome(started: Worker): Promise<string> {
  return Promise.race([
    started.fetch('http://startup.test/api/health').then(
      (res) => `served ${res.status}`,
      () => 'refused',
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('refused'), 5_000)),
  ]);
}

let worker: Worker | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await dispose(worker);
  worker = undefined;
});

afterAll(() => {
  rmSync(configDir, { recursive: true, force: true });
});

describe('Worker startup (D-058)', () => {
  it('serves requests with valid configuration', async () => {
    worker = await start(writeConfig('valid', validVars()));
    const res = await worker.fetch('http://startup.test/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('refuses to load with invalid configuration, and never prints the value', async () => {
    const secret = 'S3CRET-startup-value';
    const output = captureOutput();
    worker = await start(writeConfig('invalid', { ...validVars(), ENVIRONMENT: secret }));
    expect(await outcome(worker)).toBe('refused');

    // The refusal can be seen before its log line arrives under a busy run, so wait for the line.
    await vi.waitFor(
      () => expect(output.join('\n')).toContain('"event":"config_invalid"'),
      LOG_WAIT,
    );
    const text = output.join('\n');
    expect(text).toContain('Invalid configuration: ENVIRONMENT (invalid_value)');
    expect(text).not.toContain(secret);
  });

  it('refuses to load without the D1 binding (D-072)', async () => {
    const output = captureOutput();
    worker = await start(writeConfig('no-db', validVars(), { db: false }));
    expect(await outcome(worker)).toBe('refused');

    await vi.waitFor(
      () => expect(output.join('\n')).toContain('"code":"binding_missing"'),
      LOG_WAIT,
    );
    expect(output.join('\n')).toContain('"event":"config_invalid"');
  });

  it('refuses to load without the login rate limit binding (D-025)', async () => {
    const output = captureOutput();
    worker = await start(writeConfig('no-limiter', validVars(), { limiter: false }));
    expect(await outcome(worker)).toBe('refused');

    const text = output.join(NL);
    expect(text).toContain('"path":"LOGIN_IP_LIMITER"');
    expect(text).toContain('"code":"binding_missing"');
  });

  it('refuses to load without the erasure ledger binding (D-107)', async () => {
    const output = captureOutput();
    worker = await start(writeConfig('no-ledger', validVars(), { ledger: false }));
    expect(await outcome(worker)).toBe('refused');

    await vi.waitFor(() => expect(output.join(NL)).toContain('"path":"ERASURE_LEDGER"'), LOG_WAIT);
    expect(output.join(NL)).toContain('"code":"binding_missing"');
  });

  it('refuses to load without the error dataset binding (D-109)', async () => {
    const output = captureOutput();
    worker = await start(writeConfig('no-errors', validVars(), { errors: false }));
    expect(await outcome(worker)).toBe('refused');

    await vi.waitFor(() => expect(output.join(NL)).toContain('"path":"ERRORS"'), LOG_WAIT);
    expect(output.join(NL)).toContain('"code":"binding_missing"');
  });

  it('refuses to load with a malformed analytics token, and never prints it (D-109)', async () => {
    const bad = 'not-an-account:S3CRETTOKENVALUE';
    const output = captureOutput();
    worker = await start(writeConfig('bad-analytics', { ...validVars(), ANALYTICS_READ: bad }));
    expect(await outcome(worker)).toBe('refused');

    await vi.waitFor(() => expect(output.join(NL)).toContain('"path":"ANALYTICS_READ"'), LOG_WAIT);
    expect(output.join(NL)).not.toContain('S3CRETTOKENVALUE');
  });

  it('refuses to load with a throttle key that is too short, and never prints it', async () => {
    const weak = btoa('too-short-key');
    const output = captureOutput();
    worker = await start(writeConfig('weak-key', { ...validVars(), AUTH_THROTTLE_KEY: weak }));
    expect(await outcome(worker)).toBe('refused');

    const text = output.join(NL);
    expect(text).toContain('AUTH_THROTTLE_KEY (custom)');
    expect(text).not.toContain(weak);
  });
});
