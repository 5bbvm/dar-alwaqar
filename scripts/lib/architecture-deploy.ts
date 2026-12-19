// The deploy places (T0.8a, D-105). scripts/deploy is the only project code that runs next to a
// Cloudflare token, so its non-test files may import only four Node built-ins and each other, and
// may not spawn processes, load code dynamically or change what later steps run. tools/ holds only the pinned-wrangler package, and
// apps/api/data-fixes/ only reviewed SQL fixes.
import { posix } from 'node:path';
import { scanImports } from './import-scan.ts';

export const DEPLOY_SCRIPTS = 'scripts/deploy/';
export const TOOLS = 'tools/';
export const DATA_FIXES = 'apps/api/data-fixes/';

const DEPLOY_FILE = /^scripts\/deploy\/(?:lib\/)?[a-z0-9-]+(?:\.test)?\.ts$/;
const TEST_FILE = /\.test\.ts$/;
const TOOLS_FILES = new Set(['tools/deploy/package.json']);
const DATA_FIX_ENTRY = /^(?:(?:staging|closed)\/)?(?:\d{4}_[a-z0-9_]+\.sql|README\.md)$/;

/** The only Node built-ins deploy code may use: files, paths, hashing and small utilities. */
const ALLOWED_BUILTINS = new Set(['node:fs', 'node:path', 'node:crypto', 'node:util']);
/**
 * Ways to run or load code, or to change what later steps run, that are not import statements:
 * dynamic loaders, the runner's environment and path files, NODE_OPTIONS, and computed access to
 * process or globalThis (which could reach any of these by a built string).
 */
const BANNED_CODE =
  /\b(?:createRequire|eval|Function|dlopen|binding|getBuiltinModule)\s*\(|\bnew\s+Function\b|\b(?:GITHUB_ENV|GITHUB_PATH|NODE_OPTIONS)\b|\b(?:process|globalThis|Reflect)\s*(?:\[|\.get\b)|\bimport\.meta\.resolve\b/;

/** Packages a deploy-script test may use: the test runner and the YAML parser for the policy test. */
const TEST_PACKAGES = new Set(['vitest', 'yaml']);

export const isDeployPlace = (file: string): boolean =>
  file.startsWith(DEPLOY_SCRIPTS) || file.startsWith(TOOLS) || file.startsWith(DATA_FIXES);

export function checkDeployPlace(
  file: string,
  source: string,
  files: ReadonlyMap<string, string>,
  links: ReadonlySet<string>,
  add: (specifier: string, rule: string) => void,
): void {
  if (links.has(file)) {
    add('', 'links are not allowed in the deploy places (D-105)');
    return;
  }
  if (file.startsWith(TOOLS)) {
    if (!TOOLS_FILES.has(file)) add('', 'tools/ holds only tools/deploy/package.json (D-105)');
    return;
  }
  if (file.startsWith(DATA_FIXES)) {
    if (!DATA_FIX_ENTRY.test(file.slice(DATA_FIXES.length))) {
      add(
        '',
        'data-fixes/ holds only NNNN_name.sql files and a README, optionally under staging/ or closed/',
      );
    }
    return;
  }
  if (!DEPLOY_FILE.test(file)) {
    add('', 'scripts/deploy/ holds only .ts entry points and lib/*.ts (D-105)');
    return;
  }
  const isTest = TEST_FILE.test(file);
  if (!isTest && BANNED_CODE.test(source)) {
    add(
      '',
      'scripts/deploy code may not load code dynamically, touch GITHUB_ENV, GITHUB_PATH or NODE_OPTIONS, or index process or globalThis (D-105)',
    );
  }
  const scan = scanImports(source, { jsx: false });
  for (const error of scan.errors) add(`line ${error.line}`, error.message);
  for (const { specifier, kind } of scan.imports) {
    if (kind === 'url') {
      if (!isTest) add(specifier, 'scripts/deploy code reads files by path, not import.meta.url');
      continue;
    }
    if (kind === 'dynamic' && !isTest) {
      add(specifier, 'dynamic import() is not allowed in scripts/deploy (D-105)');
      continue;
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const target = posix.normalize(posix.join(posix.dirname(file), specifier));
      if (!target.startsWith(DEPLOY_SCRIPTS)) {
        add(specifier, 'imports from scripts/deploy stay in scripts/deploy (D-105)');
      } else if (!files.has(target)) {
        add(specifier, 'relative import does not name an existing file (with its extension)');
      } else if (TEST_FILE.test(target)) {
        add(specifier, 'test files are never imported');
      }
      continue;
    }
    if (specifier.startsWith('node:')) {
      if (!isTest && !ALLOWED_BUILTINS.has(specifier)) {
        add(
          specifier,
          'scripts/deploy code may use only node:fs, node:path, node:crypto and node:util',
        );
      }
      continue;
    }
    if (isTest && TEST_PACKAGES.has(specifier)) continue;
    add(
      specifier,
      isTest
        ? 'scripts/deploy tests may import only node:*, vitest, yaml and scripts/deploy'
        : 'scripts/deploy code may import only node:* built-ins and scripts/deploy (D-105)',
    );
  }
}
