import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ArtifactEntry,
  artifactProblems,
  buildManifest,
  fileSha256,
  listArtifact,
  MANIFEST_KEYS,
  manifestProblems,
  migrationNames,
  parseManifest,
  sha256,
} from './artifact.ts';

const COMMIT = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const WASM = `${'c'.repeat(40)}-argon2.wasm`;
const manifest = {
  environment: 'staging' as const,
  commit: COMMIT,
  migrations: ['0001_a.sql', '0002_b.sql'],
  indexSha256: HASH,
};

const GOOD: ArtifactEntry[] = [
  { path: 'deploy-manifest.json', kind: 'file' },
  { path: 'dist', kind: 'directory' },
  { path: 'dist/assets', kind: 'directory' },
  { path: 'dist/assets/app.js', kind: 'file' },
  { path: 'dist/index.html', kind: 'file' },
  { path: 'index.js', kind: 'file' },
  { path: 'jobs', kind: 'directory' },
  { path: 'jobs/index.js', kind: 'file' },
  { path: WASM, kind: 'file' },
];

describe('the manifest', () => {
  it('round-trips with exactly the allowlisted keys and no secret or ID', () => {
    const text = buildManifest(manifest);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([...MANIFEST_KEYS].sort());
    expect(parseManifest(text)).toEqual(manifest);
  });

  it.each([
    ['a short commit', { ...manifest, commit: 'abc' }, 'commit must be a full SHA'],
    ['a bad hash', { ...manifest, indexSha256: 'x' }, 'indexSha256 must be a SHA-256'],
  ])('refuses to build with %s', (_label, input, message) => {
    expect(() => buildManifest(input)).toThrow(message);
  });

  it.each([
    ['an extra key', { ...manifest, accountId: 'x' }, 'keys must be exactly'],
    [
      'a missing key',
      { environment: 'staging', commit: COMMIT, migrations: [] },
      'keys must be exactly',
    ],
    ['another environment', { ...manifest, environment: 'top' }, 'no deploy environment'],
    ['a bad commit', { ...manifest, commit: 'x' }, 'bad commit'],
    ['a bad hash', { ...manifest, indexSha256: 1 }, 'bad hash'],
    ['a bad migration', { ...manifest, migrations: ['../x.sql'] }, 'bad migration list'],
    ['a non-list', { ...manifest, migrations: 'x' }, 'bad migration list'],
  ])('refuses to parse %s', (_label, value, message) => {
    expect(() => parseManifest(JSON.stringify(value))).toThrow(message);
  });

  it('refuses a non-object', () => {
    expect(() => parseManifest('[]')).toThrow('not an object');
    expect(() => parseManifest('null')).toThrow('not an object');
  });
});

describe('artifactProblems', () => {
  it('accepts the bundle, one wasm, the manifest and the web build', () => {
    expect(artifactProblems(GOOD)).toEqual([]);
  });

  it.each<[string, ArtifactEntry[], string]>([
    ['a link', [...GOOD, { path: 'dist/x', kind: 'other' }], 'links are refused'],
    [
      'an extra folder',
      [...GOOD, { path: 'node_modules', kind: 'directory' }],
      'unexpected folder node_modules',
    ],
    [
      'an extra file',
      [...GOOD, { path: 'index.js.map', kind: 'file' }],
      'unexpected file index.js.map',
    ],
    [
      'a planted script',
      [...GOOD, { path: 'scripts/deploy/x.ts', kind: 'file' }],
      'unexpected file scripts/deploy/x.ts',
    ],
    [
      'two wasm modules',
      [...GOOD, { path: `${'d'.repeat(40)}-x.wasm`, kind: 'file' }],
      'exactly one .wasm module, found 2',
    ],
    ['no wasm', GOOD.filter((entry) => entry.path !== WASM), 'found 0'],
    [
      'no jobs bundle',
      GOOD.filter((entry) => entry.path !== 'jobs/index.js'),
      'jobs/index.js is missing',
    ],
    [
      'another file beside the jobs bundle',
      [...GOOD, { path: 'jobs/other.js', kind: 'file' }],
      'unexpected file jobs/other.js',
    ],
    ['no bundle', GOOD.filter((entry) => entry.path !== 'index.js'), 'index.js is missing'],
    ['no manifest', GOOD.filter((entry) => entry.path !== 'deploy-manifest.json'), 'is missing'],
    [
      'no page',
      GOOD.filter((entry) => entry.path !== 'dist/index.html'),
      'dist/index.html is missing',
    ],
  ])('refuses %s', (_label, entries, message) => {
    expect(artifactProblems(entries).join('\n')).toContain(message);
  });
});

describe('manifestProblems', () => {
  const expected = {
    environment: 'staging' as const,
    commit: COMMIT,
    migrations: manifest.migrations,
  };

  it('accepts a matching manifest', () => {
    expect(manifestProblems(manifest, expected)).toEqual([]);
  });

  it('names each mismatch', () => {
    expect(
      manifestProblems(
        {
          ...manifest,
          environment: 'production',
          commit: 'f'.repeat(40),
          migrations: ['0001_a.sql'],
        },
        expected,
      ),
    ).toEqual([
      'the artifact was built for production',
      'the artifact was built from another commit',
      "the artifact's migration list differs from the checkout's",
    ]);
  });
});

describe('files', () => {
  let dir = '';
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });

  it('lists an artifact without following links', () => {
    dir = mkdtempSync(join(tmpdir(), 'artifact-'));
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'index.html'), '<p>');
    writeFileSync(join(dir, 'index.js'), '');
    expect(listArtifact(dir)).toEqual([
      { path: 'dist', kind: 'directory' },
      { path: 'dist/index.html', kind: 'file' },
      { path: 'index.js', kind: 'file' },
    ]);
    expect(fileSha256(join(dir, 'dist', 'index.html'))).toBe(sha256('<p>'));
  });

  it.skipIf(process.platform === 'win32')('reports a link as other', () => {
    dir = mkdtempSync(join(tmpdir(), 'artifact-'));
    writeFileSync(join(dir, 'real'), '');
    symlinkSync(join(dir, 'real'), join(dir, 'link'));
    expect(listArtifact(dir)).toContainEqual({ path: 'link', kind: 'other' });
  });

  it('orders migration files and ignores the rest', () => {
    expect(
      migrationNames(['README.md', '0002_b.sql', 'migrations.lock.json', '0001_a.sql']),
    ).toEqual(['0001_a.sql', '0002_b.sql']);
  });
});
