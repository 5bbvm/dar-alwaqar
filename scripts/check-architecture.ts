// The agreed structure (D-062): placement and import rules over every project's src, and over the
// web app's tooling folders (D-100), and over the deploy places (D-105).
// Usage: node scripts/check-architecture.ts   (part of `pnpm check`)
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { checkArchitecture, formatViolation, type Project } from './lib/architecture.ts';

interface Manifest {
  readonly name: string;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly exports?: string | Record<string, unknown>;
}

const readManifest = (dir: string): Manifest =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;

const runtimeNames = (manifest: Manifest): string[] => [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];
const devNames = (manifest: Manifest): string[] => Object.keys(manifest.devDependencies ?? {});

function walk(dir: string, into: string[]): void {
  for (const entry of readdirSync(dir)) {
    const path = `${dir}/${entry}`;
    if (statSync(path).isDirectory()) walk(path, into);
    else into.push(path);
  }
}

const projects: Project[] = [];
const files = new Map<string, string>();
for (const group of ['apps', 'packages']) {
  for (const entry of readdirSync(group).sort()) {
    const dir = `${group}/${entry}`;
    const manifest = readManifest(dir);
    const exports =
      typeof manifest.exports === 'string'
        ? ['.']
        : Object.keys(manifest.exports ?? {}).filter((key) => key.startsWith('.'));
    projects.push({
      dir,
      name: manifest.name,
      // The web app ships what its runtime code imports, so there devDependencies are for tests
      // only (D-100); elsewhere they are declared dependencies like the others.
      dependencies: new Set(
        dir === 'apps/web'
          ? runtimeNames(manifest)
          : [...runtimeNames(manifest), ...devNames(manifest)],
      ),
      devDependencies: new Set(devNames(manifest)),
      exports: new Set(exports),
      structure: dir === 'apps/api' ? 'api' : dir === 'apps/web' ? 'web' : 'imports',
    });
    const sources: string[] = [];
    try {
      walk(`${dir}/src`, sources);
    } catch {
      continue; // a project without src
    }
    for (const file of sources) files.set(file, readFileSync(file, 'utf8'));
  }
}

// The web app's tooling folders are checked too (T0.7 plan S14); e2e/ may not exist yet.
for (const dir of ['apps/web/scripts', 'apps/web/e2e']) {
  const tooling: string[] = [];
  try {
    walk(dir, tooling);
  } catch {
    continue;
  }
  for (const file of tooling) files.set(file, readFileSync(file, 'utf8'));
}

// The API's migrations folder has its own placement rule (D-072); only names matter there.
const migrations: string[] = [];
walk('apps/api/migrations', migrations);
for (const file of migrations) files.set(file, '');

// The deploy places (D-105) are read without following links, so a link is seen and refused.
const links = new Set<string>();
function walkNoFollow(dir: string): void {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const path = `${dir}/${entry}`;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      links.add(path);
      files.set(path, '');
    } else if (stat.isDirectory()) {
      walkNoFollow(path);
    } else {
      files.set(path, readFileSync(path, 'utf8'));
    }
  }
}
for (const dir of ['scripts/deploy', 'tools', 'apps/api/data-fixes']) {
  if (existsSync(dir)) walkNoFollow(dir);
}

const root = readManifest('.');
const violations = checkArchitecture({
  projects,
  files,
  rootDevDependencies: new Set(Object.keys(root.devDependencies ?? {})),
  links,
});

if (violations.length > 0) {
  process.stderr.write(`${violations.map(formatViolation).join('\n')}\n`);
  process.stderr.write(
    `${violations.length} structure violation(s). See ARCHITECTURE §Code structure.\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`Architecture: OK (${files.size} files in ${projects.length} projects)\n`);
}
