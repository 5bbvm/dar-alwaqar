// Startup refusal (D-058): the real Worker entry, bundled and run by wrangler in workerd. With
// invalid configuration the runtime refuses to load it, so no request is ever served.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { unstable_startWorker } from 'wrangler';

const entry = fileURLToPath(new URL('./index.ts', import.meta.url));
const configDir = mkdtempSync(join(tmpdir(), 'dar-alwaqar-startup-'));

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;

function writeConfig(name: string, vars: Record<string, string>): string {
  const path = join(configDir, `${name}.json`);
  const config = {
    name: `startup-${name}`,
    main: entry,
    compatibility_date: '2026-11-27',
    send_metrics: false,
    vars,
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
    worker = await start(writeConfig('valid', { ENVIRONMENT: 'production' }));
    const res = await worker.fetch('http://startup.test/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('refuses to load with invalid configuration, and never prints the value', async () => {
    const secret = 'S3CRET-startup-value';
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

    worker = await start(writeConfig('invalid', { ENVIRONMENT: secret }));
    // The runtime never loads the script, so no response is ever produced: wrangler's dev proxy
    // either fails the request or holds it until the window below ends.
    const outcome = await Promise.race([
      worker.fetch('http://startup.test/api/health').then(
        (res) => `served ${res.status}`,
        () => 'refused',
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve('refused'), 5_000)),
    ]);
    expect(outcome).toBe('refused');

    const text = output.join('\n');
    expect(text).toContain('"event":"config_invalid"');
    expect(text).toContain('Invalid configuration: ENVIRONMENT (invalid_value)');
    expect(text).not.toContain(secret);
  });
});
