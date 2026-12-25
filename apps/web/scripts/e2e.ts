// Usage: pnpm e2e [playwright args]   (after `pnpm build`; part of `pnpm check`)
// Runs the end-to-end tests against the built app, served with the real API by `wrangler dev` on a
// fresh local database (T0.7 plan P4.2, S2). Everything the run writes (the database, the
// synthetic accounts' credentials, the Worker's settings, Playwright's output) lives in one new
// private temporary folder, deleted at the end whatever happens. The API is run as a program,
// never imported, so the apps stay separate.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CREDENTIALS_FILE,
  credentialSecrets,
  devEnv,
  E2E_BACKUP_RECIPIENT,
  E2E_EXPORT_TRIGGER,
  E2E_JOBS_PORT,
  E2E_PORT,
  E2E_PROBE,
  leakedSecrets,
  localEnv,
  newRunSecrets,
  SERVER_LOG_FILE,
  STATE_VARIABLE,
  secretValues,
  stopCommand,
} from './lib/e2e-run.ts';

const web = fileURLToPath(new URL('..', import.meta.url));
const api = join(web, '..', 'api');
const READY_TIMEOUT_MS = 60_000;

const portInUse = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

async function waitUntilReady(server: ChildProcess, probe: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('the server stopped while starting');
    try {
      if ((await fetch(probe, { signal: AbortSignal.timeout(10_000) })).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`the server was not ready within ${READY_TIMEOUT_MS / 1000} s`);
}

function stop(server: ChildProcess): void {
  if (server.pid === undefined || server.exitCode !== null) return;
  const command = stopCommand(process.platform, server.pid);
  try {
    if (command.kind === 'taskkill') execFileSync('taskkill', command.args, { stdio: 'ignore' });
    else process.kill(command.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

/** Stops the server and waits for its end, so the next one opens the same local state alone. */
async function stopped(server: ChildProcess): Promise<void> {
  const exited = new Promise<void>((resolve) => server.once('exit', () => resolve()));
  stop(server);
  if (server.exitCode === null) await exited;
}

if (!existsSync(join(web, 'dist', 'index.html'))) {
  process.stderr.write('e2e: apps/web/dist not found. Run `pnpm build` first.\n');
  process.exit(1);
}
for (const port of [E2E_PORT, E2E_JOBS_PORT]) {
  if (await portInUse(port)) {
    process.stderr.write(`e2e: port ${port} is in use; stop the other server first.\n`);
    process.exit(1);
  }
}

// The folder holds the synthetic credentials and the run's throttle key. On Windows the file modes
// below do nothing, and the per-user temporary folder's access list protects it instead.
const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-e2e-'));
let server: ChildProcess | undefined;
let run: ChildProcess | undefined;
// Interrupted (Ctrl+C, or stopped by CI): the finally below never runs, so stop and delete here.
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  process.once(signal, () => {
    for (const child of [run, server]) if (child !== undefined) stop(child);
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch {
      process.stderr.write(`e2e: could not delete ${folder}; delete it by hand.\n`);
    }
    process.exit(code);
  });
}
const runSecrets = newRunSecrets();

/**
 * The server's output must hold none of the run's secrets (review P4 item 13). When it holds none,
 * a failed run (or a server that stopped while starting) shows its end. Returns false on a leak.
 */
function checkServerLog(failed: boolean): boolean {
  let serverLog: string;
  try {
    serverLog = readFileSync(join(folder, SERVER_LOG_FILE), 'utf8');
  } catch {
    return true; // The server never started, so it wrote nothing.
  }
  let credentials: string[] = [];
  try {
    credentials = credentialSecrets(readFileSync(join(folder, CREDENTIALS_FILE), 'utf8'));
  } catch {
    // No credentials file yet: only the keys can leak.
  }
  const leaked = leakedSecrets(serverLog, [...secretValues(runSecrets), ...credentials]);
  if (leaked > 0) {
    process.stderr.write(`e2e: the server output holds ${leaked} of the run's secrets.\n`);
    return false;
  }
  if (failed)
    process.stderr.write(`e2e: the server's output ends with:\n${serverLog.slice(-20_000)}\n`);
  return true;
}

let status = 1;
try {
  const env = join(folder, 'dev.env');
  writeFileSync(env, devEnv(runSecrets), { mode: 0o600 });
  const state = join(folder, 'state');
  execFileSync(
    process.execPath,
    ['scripts/e2e-seed.ts', '--persist-to', state, '--out', join(folder, CREDENTIALS_FILE)],
    { cwd: api, stdio: 'inherit', env: localEnv(process.env) },
  );

  const wrangler = join(
    dirname(createRequire(join(api, 'package.json')).resolve('wrangler')),
    '..',
    'bin',
    'wrangler.js',
  );
  // The server's output, both streams, goes to the run's folder: the tests read it to know when
  // wrangler dev has finished restarting after a built file changed (e2e/support/server.ts), and
  // it is checked for secrets before anything of it is printed.
  const dev = (port: number, args: readonly string[]): ChildProcess => {
    const log = openSync(join(folder, SERVER_LOG_FILE), 'a', 0o600);
    const child = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--persist-to',
        state,
        '--port',
        String(port),
        '--ip',
        '127.0.0.1',
        '--show-interactive-dev-session=false',
        ...args,
      ],
      {
        cwd: api,
        // Its own process group on Linux, so stopping it stops workerd too.
        detached: process.platform !== 'win32',
        stdio: ['ignore', log, log],
        env: { ...localEnv(process.env), WRANGLER_SEND_METRICS: 'false' },
      },
    );
    closeSync(log);
    return child;
  };

  // The real jobs Worker writes the one backup the tests download, then stops (D-108).
  server = dev(E2E_JOBS_PORT, [
    '-c',
    'wrangler.jobs.jsonc',
    '--var',
    `BACKUP_RECIPIENT:${E2E_BACKUP_RECIPIENT}`,
  ]);
  await waitUntilReady(server, E2E_EXPORT_TRIGGER);
  await stopped(server);

  server = dev(E2E_PORT, ['--env-file', env]);
  await waitUntilReady(server, E2E_PROBE);

  const playwright = join(
    dirname(createRequire(join(web, 'package.json')).resolve('@playwright/test/package.json')),
    'cli.js',
  );
  run = spawn(process.execPath, [playwright, 'test', ...process.argv.slice(2)], {
    cwd: web,
    stdio: 'inherit',
    env: { ...localEnv(process.env), [STATE_VARIABLE]: folder },
  });
  const playwrightRun = run;
  status = await new Promise<number>((resolve) =>
    playwrightRun.once('exit', (code) => resolve(code ?? 1)),
  );
  if (!checkServerLog(status !== 0)) status = 1;
} catch (error) {
  process.stderr.write(`e2e: ${error instanceof Error ? error.message : String(error)}\n`);
  status = 1;
  checkServerLog(true);
} finally {
  if (server !== undefined) stop(server);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exitCode = status;
