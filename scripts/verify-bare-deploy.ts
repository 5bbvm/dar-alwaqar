// Proves, offline, that a deploy without `--env` is refused before any code is uploaded (D-093,
// D-115). It runs the deploy jobs' own wrangler with the real wrangler.jsonc against a stub of the
// Cloudflare API on 127.0.0.1, with a made-up token and account, so nothing can reach Cloudflare.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bareDeployProblems, requestLine, stubAnswer } from './lib/bare-deploy.ts';

const WRANGLER = resolve('tools/deploy/node_modules/wrangler/bin/wrangler.js');
const CONFIG = resolve('apps/api/wrangler.jsonc');
const ACCOUNT = '0'.repeat(32);
const TIMEOUT_MS = 60_000;

const requests: string[] = [];
const server = createServer((request, response) => {
  const line = requestLine(request.method ?? '', request.url ?? '/', ACCOUNT);
  requests.push(line);
  request.resume();
  request.on('end', () => {
    const { status, body } = stubAnswer(line);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(body);
  });
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const { port } = server.address() as AddressInfo;

const root = mkdtempSync(join(tmpdir(), 'bare-deploy-'));
try {
  const assets = join(root, 'dist');
  mkdirSync(assets);
  writeFileSync(join(assets, 'index.html'), '<!doctype html><title>stub</title>\n');
  const script = join(root, 'index.js');
  writeFileSync(script, 'export default { fetch: () => new Response("stub") };\n');
  const envFile = join(root, 'empty.env');
  writeFileSync(envFile, '');

  // Nothing inherited that names an account, a token or another API, and wrangler's own files (its
  // saved login included) are looked for in the temporary folder.
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(?:CLOUDFLARE_|CF_|WRANGLER_|XDG_|npm_|pnpm_|https?_proxy$)/i.test(key))
      env[key] = value;
  }
  Object.assign(env, {
    CLOUDFLARE_API_TOKEN: 'stub',
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    CLOUDFLARE_API_BASE_URL: `http://127.0.0.1:${port}`,
    WRANGLER_SEND_METRICS: 'false',
    // The banner's update check would ask the npm registry.
    WRANGLER_HIDE_BANNER: 'true',
    XDG_CONFIG_HOME: join(root, 'config'),
    HOME: root,
    USERPROFILE: root,
    CI: 'true',
  });

  let output = '';
  const child = spawn(
    process.execPath,
    [WRANGLER, 'deploy', script, '--no-bundle', '--assets', assets, '-c', CONFIG].concat([
      '--env-file',
      envFile,
    ]),
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT_MS },
  );
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  const exitCode = await new Promise<number | null>((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });

  const problems = bareDeployProblems(output, exitCode, requests);
  if (problems.length > 0) {
    process.stderr.write(`A deploy without --env was not refused as recorded (D-115):\n`);
    for (const problem of problems) process.stderr.write(`- ${problem}\n`);
    process.stderr.write(`\nwrangler said:\n${output}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write('A deploy without --env is refused, and uploads no code (D-115)\n');
  }
} finally {
  server.closeAllConnections();
  server.close();
  rmSync(root, { recursive: true, force: true });
}
