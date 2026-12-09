// The agreed structure (D-062): placement and import rules over every project's src.
// Usage: node scripts/check-architecture.ts   (part of `pnpm check`)
import { readdirSync, readFileSync, statSync } from 'node:fs';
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

const names = (manifest: Manifest): Set<string> =>
  new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);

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
      dependencies: names(manifest),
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

// The API's migrations folder has its own placement rule (D-072); only names matter there.
const migrations: string[] = [];
walk('apps/api/migrations', migrations);
for (const file of migrations) files.set(file, '');

const root = readManifest('.');
const violations = checkArchitecture({
  projects,
  files,
  rootDevDependencies: new Set(Object.keys(root.devDependencies ?? {})),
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
