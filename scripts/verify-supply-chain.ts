// Proves, offline, that this repository's pnpm supply-chain settings refuse what they claim to
// refuse (D-024, D-054). It serves synthetic packages from a mock npm registry on 127.0.0.1 and
// runs the real pnpm against them in throwaway projects that copy `pnpm-workspace.yaml`.
// Run it through pnpm (`pnpm supply-chain`): it uses the calling pnpm's own entry script.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nonRegistryResolutions } from './lib/lockfile.ts';
import { type BuiltPackage, buildPackage, type MockPackage } from './lib/mock-registry.ts';

const SCOPE = '@dar-alwaqar-mock';
const BUDGET_SECONDS = 15;
const started = Date.now();

// pnpm itself: when run through `pnpm`, npm_execpath is the running pnpm (a native binary in
// pnpm 12, or a JavaScript entry for other installs). No shell is involved either way.
const pnpmPath = process.env['npm_execpath'] ?? '';
if (pnpmPath === '' || !existsSync(pnpmPath)) {
  process.stderr.write('Run this through pnpm: pnpm supply-chain\n');
  process.exit(1);
}
const pnpmCommand: [string, string[]] = /\.[cm]?js$/.test(pnpmPath)
  ? [process.execPath, [pnpmPath]]
  : [pnpmPath, []];
const pnpmPackageManager = (
  JSON.parse(readFileSync('package.json', 'utf8')) as { packageManager: string }
).packageManager;
const workspaceSettings = readFileSync('pnpm-workspace.yaml', 'utf8')
  .replace(/^packages:\n(?:\s+- .*\n)+/m, '')
  .replace(/\r\n/g, '\n');

// A clean environment: nothing inherited from the calling pnpm, the user's .npmrc or its tokens.
const baseEnv: NodeJS.ProcessEnv = {};
for (const [key, value] of Object.entries(process.env)) {
  if (!/^(?:npm_|pnpm_)/i.test(key)) baseEnv[key] = value;
}

const root = mkdtempSync(join(tmpdir(), 'supply-chain-'));

function packages(): MockPackage[] {
  const name = (base: string): string => `${SCOPE}/${base}`;
  return [
    { name: name('mature'), versions: [{ version: '1.0.0', publishedDaysAgo: 30 }] },
    { name: name('fresh'), versions: [{ version: '1.0.0', publishedDaysAgo: 1 }] },
    { name: name('child'), versions: [{ version: '1.0.0', publishedDaysAgo: 30 }] },
    {
      name: name('trust'),
      versions: [
        { version: '1.0.0', publishedDaysAgo: 30, trust: 'trusted-publisher' },
        { version: '1.1.0', publishedDaysAgo: 20, trust: 'none' },
      ],
    },
    {
      name: name('builder'),
      versions: [
        { version: '1.0.0', publishedDaysAgo: 30, scripts: { postinstall: 'node index.js' } },
      ],
    },
  ];
}

// A real git repository served over git's "dumb" HTTP protocol by the mock server, so a remote git
// source resolves and only the policy can refuse it.
const GIT_PATH = '/git/child.git/';
function createGitRepo(): string {
  const dir = join(root, 'git-child');
  mkdirSync(dir);
  const manifest = { name: `${SCOPE}/child`, version: '1.0.0' };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest)}\n`);
  const git = (...args: string[]): void => {
    const identity = ['-c', 'user.name=probe', '-c', 'user.email=probe@example.com'];
    execFileSync('git', [...identity, ...args], { cwd: dir, stdio: 'ignore' });
  };
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'probe');
  git('tag', 'v1.0.0');
  const bare = join(root, 'child.git');
  execFileSync('git', ['clone', '-q', '--bare', dir, bare], { stdio: 'ignore' });
  execFileSync('git', ['update-server-info'], { cwd: bare, stdio: 'ignore' });
  return bare;
}
const gitBareRepo = createGitRepo();

function serveGitFile(path: string): Buffer | undefined {
  const relative = path.slice(GIT_PATH.length);
  if (relative.split('/').some((part) => part === '..' || part === '')) return undefined;
  try {
    return readFileSync(join(gitBareRepo, ...relative.split('/')));
  } catch {
    return undefined;
  }
}

function startRegistry(): Promise<{ server: Server; origin: string }> {
  const built = new Map<string, BuiltPackage>();
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
    if (path.startsWith(GIT_PATH)) {
      const file = serveGitFile(path);
      response.writeHead(file === undefined ? 404 : 200);
      response.end(file);
      return;
    }
    for (const pkg of built.values()) {
      const tarball = pkg.tarballs.get(path);
      if (tarball !== undefined) {
        response.writeHead(200, { 'content-type': 'application/octet-stream' });
        response.end(tarball);
        return;
      }
    }
    const pkg = built.get(path.slice(1));
    if (pkg === undefined) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"error":"not found"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(pkg.packument));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const now = new Date();
      const list = packages();
      // The exotic parent depends on a child by direct tarball URL, not by registry version.
      list.push({
        name: `${SCOPE}/exotic-parent`,
        versions: [
          {
            version: '1.0.0',
            publishedDaysAgo: 30,
            dependencies: { [`${SCOPE}/fresh`]: `${origin}/${SCOPE}/fresh/-/fresh-1.0.0.tgz` },
          },
        ],
      });
      const otherHost = origin.replace('127.0.0.1', 'localhost');
      list.push({
        name: `${SCOPE}/exotic-other-host`,
        versions: [
          {
            version: '1.0.0',
            publishedDaysAgo: 30,
            dependencies: { [`${SCOPE}/child`]: `${otherHost}/${SCOPE}/child/-/child-1.0.0.tgz` },
          },
        ],
      });
      list.push({
        name: `${SCOPE}/exotic-git`,
        versions: [
          {
            version: '1.0.0',
            publishedDaysAgo: 30,
            dependencies: { [`${SCOPE}/child`]: `git+${origin}${GIT_PATH.slice(0, -1)}#v1.0.0` },
          },
        ],
      });
      for (const pkg of list) built.set(pkg.name, buildPackage(pkg, origin, now));
      resolve({ server, origin });
    });
  });
}

interface Outcome {
  readonly status: number;
  readonly output: string;
  readonly dir: string;
}

function project(origin: string, label: string, settings = workspaceSettings): string {
  const dir = join(root, label);
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'supply-chain-probe', private: true, packageManager: pnpmPackageManager })}\n`,
  );
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), settings);
  writeFileSync(join(dir, '.npmrc'), `registry=${origin}/\n`);
  return dir;
}

// Asynchronous on purpose: the mock registry runs in this process, so a synchronous spawn would
// block the event loop and pnpm would wait forever.
function pnpm(dir: string, args: readonly string[]): Promise<Outcome> {
  const userConfig = join(root, 'user.npmrc');
  writeFileSync(userConfig, '');
  const env = {
    ...baseEnv,
    npm_config_userconfig: userConfig,
    npm_config_store_dir: join(root, 'store'),
    npm_config_cache_dir: join(root, 'cache'),
    CI: 'true',
  };
  const [command, prefix] = pnpmCommand;
  const child = spawn(command, [...prefix, ...args, '--reporter=append-only'], { cwd: dir, env });
  let output = '';
  const collect = (chunk: Buffer): void => {
    output += chunk.toString('utf8');
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`pnpm ${args.join(' ')} timed out:\n${output}`));
    }, 120_000);
    child.on('error', reject);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status: status ?? -1, output, dir });
    });
  });
}

/** A short, stable name for what pnpm did. */
function classify(outcome: Outcome): string {
  if (outcome.status === 0) return 'installs';
  const code = /ERR_PNPM_[A-Z_]+/.exec(outcome.output)?.[0];
  if (code !== undefined) return code;
  // pnpm 12 reports a trust downgrade without an ERR_PNPM code.
  if (/High-risk trust downgrade/.test(outcome.output)) return 'trust downgrade refused';
  return `exit ${outcome.status}`;
}

interface Case {
  readonly id: string;
  readonly claim: string;
  readonly run: (origin: string) => Promise<string>;
  readonly expect: string;
}

const add = (spec: string) => async (origin: string) =>
  classify(await pnpm(project(origin, spec.replace(/[^a-z0-9]+/gi, '-')), ['add', spec]));

const cases: Case[] = [
  {
    id: 'control',
    claim: 'a mature registry package installs (the harness works)',
    run: add(`${SCOPE}/mature@1.0.0`),
    expect: 'installs',
  },
  {
    id: 'a',
    claim: 'minimumReleaseAge refuses a version published 1 day ago',
    run: add(`${SCOPE}/fresh@1.0.0`),
    expect: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION',
  },
  {
    // pnpm resolves a tarball URL on the registry's own host as that registry version, so the
    // release age still applies. The lockfile rule (D-054) would flag it if pnpm stopped doing so.
    id: 'b1',
    claim: 'a tarball-URL subdependency on the registry host, 1 day old, is refused',
    run: async (origin) => {
      const outcome = await pnpm(project(origin, 'exotic-same-host'), [
        'add',
        `${SCOPE}/exotic-parent@1.0.0`,
      ]);
      if (outcome.status !== 0) return classify(outcome);
      const lockfile = readFileSync(join(outcome.dir, 'pnpm-lock.yaml'), 'utf8');
      return nonRegistryResolutions(lockfile).length > 0
        ? 'installs; lockfile rule flags it'
        : 'installs; lockfile rule MISSES it';
    },
    expect: 'ERR_PNPM_NO_MATURE_MATCHING_VERSION',
  },
  {
    id: 'b2',
    claim: 'blockExoticSubdeps refuses a tarball-URL subdependency on another host',
    run: add(`${SCOPE}/exotic-other-host@1.0.0`),
    expect: 'ERR_PNPM_EXOTIC_SUBDEP',
  },
  {
    id: 'b3',
    claim: 'blockExoticSubdeps refuses a subdependency from a remote git repository',
    run: add(`${SCOPE}/exotic-git@1.0.0`),
    expect: 'ERR_PNPM_EXOTIC_SUBDEP',
  },
  {
    id: 'c',
    claim: 'trustPolicy no-downgrade refuses a release that lost its trusted publisher',
    run: add(`${SCOPE}/trust@1.1.0`),
    expect: 'trust downgrade refused',
  },
  {
    id: 'd',
    claim: 'strictDepBuilds refuses an unreviewed install script',
    run: add(`${SCOPE}/builder@1.0.0`),
    expect: 'ERR_PNPM_IGNORED_BUILDS',
  },
  {
    id: 'e',
    claim: 'a frozen install refuses a lockfile that pins a version published 1 day ago',
    run: async (origin) => {
      const relaxed = workspaceSettings.replace(/^minimumReleaseAge: .*$/m, 'minimumReleaseAge: 0');
      if (relaxed === workspaceSettings) return 'setup failed: minimumReleaseAge not found';
      const dir = project(origin, 'frozen-fresh', relaxed);
      const generated = await pnpm(dir, ['add', `${SCOPE}/fresh@1.0.0`]);
      if (generated.status !== 0) return `setup failed: ${classify(generated)}`;
      writeFileSync(join(dir, 'pnpm-workspace.yaml'), workspaceSettings);
      rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
      return classify(await pnpm(dir, ['install', '--frozen-lockfile']));
    },
    expect: 'ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION',
  },
];

const { server, origin } = await startRegistry();
let failed = false;
try {
  for (const testCase of cases) {
    const observed = await testCase.run(origin);
    const pass = observed === testCase.expect;
    if (!pass) failed = true;
    process.stdout.write(
      `${pass ? 'ok  ' : 'FAIL'} (${testCase.id}) ${testCase.claim}: ${observed}\n`,
    );
    if (!pass) process.stderr.write(`     expected: ${testCase.expect}\n`);
  }
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
const seconds = (Date.now() - started) / 1000;
process.stdout.write(
  `Supply-chain proofs: ${failed ? 'FAILED' : 'OK'} in ${seconds.toFixed(1)} s\n`,
);
if (seconds > BUDGET_SECONDS) {
  process.stderr.write(`Supply-chain proofs exceeded their ${BUDGET_SECONDS} s budget.\n`);
  failed = true;
}
if (failed) process.exitCode = 1;
