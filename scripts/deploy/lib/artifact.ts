// The deploy artifact: what the secretless build job hands to the token job (T0.8a plan §3.2). Its
// manifest is a cross-check only; the token job takes no security decision from it. Artifacts of a
// public repository can be downloaded by anyone, so the manifest's keys are an allowlist with no
// secret and no ID.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import type { DeployEnvironment } from './target.ts';

export const MANIFEST_FILE = 'deploy-manifest.json';
/** The jobs Worker's bundle (D-108). */
export const JOBS_FOLDER = 'jobs';
export const JOBS_ENTRY = 'jobs/index.js';
export const MANIFEST_KEYS = ['environment', 'commit', 'migrations', 'indexSha256'] as const;

export interface Manifest {
  readonly environment: DeployEnvironment;
  readonly commit: string;
  readonly migrations: readonly string[];
  readonly indexSha256: string;
}

const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** The migration file names in a folder, in apply order. */
export const migrationNames = (names: readonly string[]): string[] =>
  names.filter((name) => MIGRATION_FILE.test(name)).sort();

export const sha256 = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

export function buildManifest(input: Manifest): string {
  if (!COMMIT.test(input.commit)) throw new Error('commit must be a full SHA');
  if (!SHA256.test(input.indexSha256)) throw new Error('indexSha256 must be a SHA-256');
  const manifest: Manifest = {
    environment: input.environment,
    commit: input.commit,
    migrations: [...input.migrations],
    indexSha256: input.indexSha256,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Parses a manifest; refuses any key outside the allowlist or any malformed value. */
export function parseManifest(text: string): Manifest {
  const value = JSON.parse(text) as unknown;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('the manifest is not an object');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join() !== [...MANIFEST_KEYS].sort().join()) {
    throw new Error(`the manifest's keys must be exactly ${MANIFEST_KEYS.join(', ')}`);
  }
  const { environment, commit, migrations, indexSha256 } = record;
  if (environment !== 'staging' && environment !== 'production') {
    throw new Error('the manifest names no deploy environment');
  }
  if (typeof commit !== 'string' || !COMMIT.test(commit)) throw new Error('bad commit');
  if (typeof indexSha256 !== 'string' || !SHA256.test(indexSha256)) throw new Error('bad hash');
  if (
    !Array.isArray(migrations) ||
    !migrations.every((name) => typeof name === 'string' && MIGRATION_FILE.test(name))
  ) {
    throw new Error('bad migration list');
  }
  return { environment, commit, migrations: migrations as string[], indexSha256 };
}

export interface ArtifactEntry {
  /** POSIX path relative to the artifact root. */
  readonly path: string;
  readonly kind: 'file' | 'directory' | 'other';
}

/** Lists an artifact folder without following links; anything not a file or folder is `other`. */
export function listArtifact(root: string): ArtifactEntry[] {
  const entries: ArtifactEntry[] = [];
  const walk = (relative: string): void => {
    for (const name of readdirSync(posix.join(root, relative)).sort()) {
      const path = relative === '' ? name : `${relative}/${name}`;
      const stat = lstatSync(posix.join(root, path));
      if (stat.isDirectory()) {
        entries.push({ path, kind: 'directory' });
        walk(path);
      } else {
        entries.push({ path, kind: stat.isFile() ? 'file' : 'other' });
      }
    }
  };
  walk('');
  return entries;
}

/**
 * The artifact may hold only the API's bundle with its one wasm module, the jobs Worker's bundle, the
 * manifest and the web build. The jobs bundle has a folder of its own: wrangler attaches the modules it
 * finds beside an unbundled entry.
 */
export function artifactProblems(entries: readonly ArtifactEntry[]): string[] {
  const problems: string[] = [];
  let wasm = 0;
  let index = false;
  let jobs = false;
  let manifest = false;
  let webIndex = false;
  for (const { path, kind } of entries) {
    if (kind === 'other') {
      problems.push(`${path} is neither a file nor a folder (links are refused)`);
    } else if (kind === 'directory') {
      if (path !== JOBS_FOLDER && path !== 'dist' && !path.startsWith('dist/')) {
        problems.push(`unexpected folder ${path}`);
      }
    } else if (path === 'index.js') {
      index = true;
    } else if (path === JOBS_ENTRY) {
      jobs = true;
    } else if (path === MANIFEST_FILE) {
      manifest = true;
    } else if (/^[0-9a-f]{40}-[a-z0-9-]+\.wasm$/.test(path)) {
      wasm += 1;
    } else if (path.startsWith('dist/')) {
      if (path === 'dist/index.html') webIndex = true;
    } else {
      problems.push(`unexpected file ${path}`);
    }
  }
  if (!index) problems.push('index.js is missing');
  if (!jobs) problems.push(`${JOBS_ENTRY} is missing`);
  if (!manifest) problems.push(`${MANIFEST_FILE} is missing`);
  if (!webIndex) problems.push('dist/index.html is missing');
  if (wasm !== 1) problems.push(`expected exactly one .wasm module, found ${wasm}`);
  return problems;
}

/** Cross-checks the manifest against this run and the checkout. */
export function manifestProblems(
  manifest: Manifest,
  expected: { environment: DeployEnvironment; commit: string; migrations: readonly string[] },
): string[] {
  const problems: string[] = [];
  if (manifest.environment !== expected.environment) {
    problems.push(`the artifact was built for ${manifest.environment}`);
  }
  if (manifest.commit !== expected.commit)
    problems.push('the artifact was built from another commit');
  if (manifest.migrations.join() !== expected.migrations.join()) {
    problems.push("the artifact's migration list differs from the checkout's");
  }
  return problems;
}

/** The SHA-256 of a file's bytes. */
export const fileSha256 = (path: string): string => sha256(readFileSync(path));
