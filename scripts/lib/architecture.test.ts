import { describe, expect, it } from 'vitest';
import {
  type ArchitectureInput,
  apiEdgeAllowed,
  checkArchitecture,
  classifyApi,
  formatViolation,
  moduleCycles,
  type Project,
} from './architecture.ts';

const api: Project = {
  dir: 'apps/api',
  name: '@dar-alwaqar/api',
  dependencies: new Set(['hono', '@dar-alwaqar/shared', 'wrangler', 'age-encryption']),
  exports: new Set(),
  structure: 'api',
};
const shared: Project = {
  dir: 'packages/shared',
  name: '@dar-alwaqar/shared',
  dependencies: new Set(),
  exports: new Set(['.']),
  structure: 'imports',
};
const web: Project = {
  dir: 'apps/web',
  name: '@dar-alwaqar/web',
  dependencies: new Set(['@dar-alwaqar/api']),
  exports: new Set(),
  structure: 'imports',
};

/** A well-formed API tree; each test adds or overrides files. */
const BASE: Record<string, string> = {
  'apps/api/src/index.ts':
    "import { env } from 'cloudflare:workers';\nimport { createApp } from './app.ts';",
  'apps/api/src/app.ts':
    "import { a } from './modules/alpha/index.ts';\nimport { b } from './modules/beta/index.ts';\nimport { h } from './platform/http/types.ts';",
  'apps/api/src/platform/http/types.ts': "import { Hono } from 'hono';",
  'apps/api/src/platform/db/client.ts': '',
  'apps/api/src/modules/alpha/index.ts':
    "import { r } from './routes.ts';\nimport type { M } from './model.ts';",
  'apps/api/src/modules/alpha/routes.ts': "import { s } from './service.ts';",
  'apps/api/src/modules/alpha/service.ts':
    "import { q } from './repository.ts';\nimport { b } from '../beta/index.ts';",
  'apps/api/src/modules/alpha/repository.ts': "import { db } from '../../platform/db/client.ts';",
  'apps/api/src/modules/alpha/model.ts': "import { x } from '@dar-alwaqar/shared';",
  'apps/api/src/modules/beta/index.ts': "import { s } from './service/index.ts';",
  'apps/api/src/modules/beta/service/index.ts': "import { t } from './helpers.ts';",
  'apps/api/src/modules/beta/service/helpers.ts': '',
  'apps/api/src/testing/fixtures.ts': "import { h } from '../platform/http/types.ts';",
  'apps/api/src/app.test.ts':
    "import { it } from 'vitest';\nimport { createApp } from './app.ts';\nimport { f } from './testing/fixtures.ts';\nimport { env } from 'cloudflare:workers';",
  'apps/api/src/modules/alpha/service.test.ts': "import { q } from './repository.ts';",
  'apps/api/src/startup.node.test.ts': "import { join } from 'node:path';",
  'packages/shared/src/index.ts': "export { x } from './x.ts';",
  'packages/shared/src/x.ts': '',
  'apps/web/src/main.ts': '',
  'apps/web/src/logo.svg': '<svg/>',
};

function check(overrides: Record<string, string | undefined> = {}): string[] {
  const files = new Map<string, string>();
  for (const [path, source] of Object.entries({ ...BASE, ...overrides })) {
    if (source !== undefined) files.set(path, source);
  }
  const input: ArchitectureInput = {
    projects: [api, shared, web],
    files,
    rootDevDependencies: new Set(['vitest']),
  };
  return checkArchitecture(input).map(formatViolation);
}

describe('checkArchitecture: the agreed tree', () => {
  it('accepts the base tree', () => {
    expect(check()).toEqual([]);
  });
});

describe('the web tooling folders (T0.7 plan S14)', () => {
  const tooling = (files: Record<string, string>): string[] =>
    checkArchitecture({
      projects: [{ ...web, devDependencies: new Set(['@playwright/test']) }],
      files: new Map(Object.entries({ 'apps/web/src/platform/i18n/strings.ts': '', ...files })),
      rootDevDependencies: new Set(['vitest']),
    }).map(formatViolation);

  it('accepts scripts, tests, the icon sources and the allowed imports', () => {
    expect(
      tooling({
        'apps/web/scripts/lib/a.ts':
          "import { b } from './b.ts';\nimport { join } from 'node:path';",
        'apps/web/scripts/lib/b.ts': "import { chromium } from '@playwright/test';",
        'apps/web/scripts/lib/a.test.ts':
          "import { it } from 'vitest';\nimport { a } from './a.ts';",
        'apps/web/scripts/icon/mark.svg': '<svg/>',
        'apps/web/e2e/login.spec.ts':
          "import { test } from '@playwright/test';\nimport { strings } from '../src/platform/i18n/strings.ts';\nimport { c } from './support/c.ts';",
        'apps/web/e2e/support/c.ts':
          "import { adminStrings } from '../../src/roles/admin/strings.ts';\nimport { mfaStrings } from '../../src/roles/admin/sign-in/strings.ts';\nimport { f } from '../../src/features/attendance/strings.ts';\nimport { e } from '../../src/features/attendance/evaluation/strings.ts';",
        'apps/web/src/roles/admin/strings.ts': '',
        'apps/web/src/roles/admin/sign-in/strings.ts': '',
        'apps/web/src/features/attendance/strings.ts': '',
        'apps/web/src/features/attendance/evaluation/strings.ts': '',
      }),
    ).toEqual([]);
  });

  it.each([
    ['a non-TypeScript file', { 'apps/web/e2e/notes.md': '' }, 'only .ts files'],
    ['an SVG outside icon/', { 'apps/web/scripts/x.svg': '' }, 'only .ts files'],
    [
      'a script reaching into src',
      { 'apps/web/scripts/a.ts': "import { x } from '../src/app/app.tsx';" },
      'stay in apps/web/scripts/',
    ],
    [
      'a test reaching other source',
      { 'apps/web/e2e/a.spec.ts': "import { x } from '../src/platform/api/client.ts';" },
      'stay in apps/web/e2e/',
    ],
    [
      'a test reaching the code of a feature',
      { 'apps/web/e2e/a.spec.ts': "import { x } from '../src/features/attendance/load.ts';" },
      'stay in apps/web/e2e/',
    ],
    [
      'the tests reaching the scripts',
      { 'apps/web/e2e/a.spec.ts': "import { x } from '../scripts/lib/a.ts';" },
      'stay in apps/web/e2e/',
    ],
    ['a missing file', { 'apps/web/e2e/a.ts': "import { x } from './gone.ts';" }, 'existing file'],
    [
      'an imported test',
      { 'apps/web/e2e/a.ts': "import { x } from './b.test.ts';", 'apps/web/e2e/b.test.ts': '' },
      'never imported',
    ],
    ['an undeclared package', { 'apps/web/e2e/a.ts': "import x from 'left-pad';" }, 'not declared'],
    ['a path alias', { 'apps/web/e2e/a.ts': "import x from '@/x';" }, 'path aliases'],
  ])('refuses %s', (_, files, rule) => {
    expect(tooling(files).join('\n')).toContain(rule);
  });
});

describe('placement', () => {
  it.each([
    'apps/api/src/utils.ts',
    'apps/api/src/helpers/format.ts',
    'apps/api/src/modules/alpha/helpers.ts',
    'apps/api/src/modules/Alpha/index.ts',
    'apps/api/src/platform/loose.ts',
  ])('rejects %s', (path) => {
    expect(check({ [path]: '' })).toEqual([
      `${path}: file outside a known place (ARCHITECTURE §Code structure) (D-062)`,
    ]);
  });

  it('rejects a test file outside a known place', () => {
    expect(check({ 'apps/api/src/misc/thing.test.ts': '' })).toEqual([
      'apps/api/src/misc/thing.test.ts: test file outside a known place (D-062)',
    ]);
  });

  it.each(['apps/api/src/a.js', 'packages/shared/src/b.mts', 'apps/api/src/c.tsx'])(
    'rejects the source extension of %s',
    (path) => {
      expect(check({ [path]: '' })).toEqual([
        `${path}: only .ts source files are allowed under src (and .tsx in apps/web) (D-062)`,
      ]);
    },
  );

  it('allows .tsx in apps/web and ignores assets', () => {
    expect(check({ 'apps/web/src/app.tsx': '' })).toEqual([]);
  });
});

describe('migrations placement (D-072)', () => {
  it('accepts migrations, the lock and the README', () => {
    expect(
      check({
        'apps/api/migrations/0001_accounts.sql': '',
        'apps/api/migrations/0002_audit_log.sql': '',
        'apps/api/migrations/migrations.lock.json': '',
        'apps/api/migrations/README.md': '',
      }),
    ).toEqual([]);
  });

  it.each([
    'apps/api/migrations/seed.ts',
    'apps/api/migrations/other.json',
    'apps/api/migrations/1_short.sql',
    'apps/api/migrations/0001_Upper.sql',
    'apps/api/migrations/nested/0001_x.sql',
  ])('rejects %s', (path) => {
    expect(check({ [path]: '' })).toEqual([
      `${path}: migrations/ holds only NNNN_name.sql files, migrations.lock.json and README.md (D-062)`,
    ]);
  });
});

describe('the deploy places (D-105)', () => {
  const lib = 'scripts/deploy/lib/x.ts';

  it('accepts Node built-ins and sibling imports, and test packages in tests', () => {
    expect(
      check({
        'scripts/deploy/entry.ts':
          "import { x } from './lib/x.ts';\nimport { readFileSync } from 'node:fs';",
        [lib]: 'export const x = 1;',
        'scripts/deploy/lib/x.test.ts':
          "import { it } from 'vitest';\nimport { parse } from 'yaml';\nimport { createRequire } from 'node:module';\nimport { x } from './x.ts';",
        'tools/deploy/package.json': '{}',
        'apps/api/data-fixes/README.md': '',
        'apps/api/data-fixes/0001_fix.sql': '',
        'apps/api/data-fixes/staging/0002_seed.sql': '',
        'apps/api/data-fixes/staging/README.md': '',
      }),
    ).toEqual([]);
  });

  it.each([
    ["import { x } from 'wrangler';", 'may import only node:* built-ins and scripts/deploy'],
    ["import { spawn } from 'node:child_process';", 'may use only node:fs, node:path'],
    ["import { createRequire } from 'node:module';", 'may use only node:fs, node:path'],
    ["import { tmpdir } from 'node:os';", 'may use only node:fs, node:path'],
    ["const m = process.getBuiltinModule('node:child_process');", 'may not load code dynamically'],
    ["appendFileSync(process.env['GITHUB_ENV'] ?? '', 'X=1');", 'touch GITHUB_ENV'],
    ['const p = process.env.GITHUB_PATH;', 'touch GITHUB_ENV, GITHUB_PATH'],
    ["const o = 'NODE_OPTIONS';", 'NODE_OPTIONS'],
    ["const b = process['bind' + 'ing'];", 'index process or globalThis'],
    ["const e = globalThis['ev' + 'al'];", 'index process or globalThis'],
    ["const r = import.meta.resolve('x');", 'may not load code dynamically'],
    ["const m = await import('./y.ts');", 'dynamic import() is not allowed'],
    ['const r = createRequire(import.meta.url);', 'may not load code dynamically'],
    ["eval('1');", 'may not load code dynamically'],
    ["const f = new Function('return 1');", 'may not load code dynamically'],
    ["const u = new URL('./y.ts', import.meta.url);", 'reads files by path, not import.meta.url'],
    ["import { a } from '../../lib/architecture.ts';", 'stay in scripts/deploy'],
    ["import { a } from './missing.ts';", 'does not name an existing file'],
    ["const r = require('x');", 'require() is not allowed'],
  ])('refuses %s in non-test code', (source, rule) => {
    expect(check({ [lib]: source }).join('\n')).toContain(rule);
  });

  it('refuses a package other than vitest and yaml in tests, and importing a test', () => {
    expect(
      check({ 'scripts/deploy/lib/x.test.ts': "import { x } from 'wrangler';" }).join('\n'),
    ).toContain('tests may import only node:*, vitest, yaml and scripts/deploy');
    expect(
      check({ [lib]: "import { y } from './y.test.ts';", 'scripts/deploy/lib/y.test.ts': '' }).join(
        '\n',
      ),
    ).toContain('test files are never imported');
  });

  it.each([
    ['scripts/deploy/lib/deep/x.ts', 'holds only .ts entry points and lib/*.ts'],
    ['scripts/deploy/x.js', 'holds only .ts entry points and lib/*.ts'],
    ['tools/other/package.json', 'tools/ holds only tools/deploy/package.json'],
    ['tools/deploy/index.js', 'tools/ holds only tools/deploy/package.json'],
    ['apps/api/data-fixes/fix.sql', 'data-fixes/ holds only NNNN_name.sql files'],
    ['apps/api/data-fixes/prod/0001_x.sql', 'data-fixes/ holds only NNNN_name.sql files'],
    ['apps/api/data-fixes/0001_x.ts', 'data-fixes/ holds only NNNN_name.sql files'],
  ])('refuses the placement %s', (path, rule) => {
    expect(check({ [path]: '' }).join('\n')).toContain(rule);
  });

  it('refuses a link in the deploy places', () => {
    const files = new Map([['apps/api/data-fixes/0001_x.sql', '']]);
    const violations = checkArchitecture({
      projects: [api, shared, web],
      files,
      rootDevDependencies: new Set(['vitest']),
      links: new Set(['apps/api/data-fixes/0001_x.sql']),
    }).map(formatViolation);
    expect(violations.join('\n')).toContain('links are not allowed in the deploy places');
  });
});

describe('import rules (allowlist)', () => {
  const holes: [string, string, string, string][] = [
    [
      'the entry reaching into module internals',
      'apps/api/src/app.ts',
      "import { r } from './modules/alpha/routes.ts';",
      'entry-app → alpha/routes',
    ],
    [
      'a module importing the composition root',
      'apps/api/src/modules/alpha/service.ts',
      "import { createApp } from '../../app.ts';",
      'alpha/service → entry-app',
    ],
    [
      'a module index re-exporting its repository',
      'apps/api/src/modules/alpha/index.ts',
      "export * from './repository.ts';",
      'alpha/index → alpha/repository',
    ],
    [
      'a type-only import that skips a layer',
      'apps/api/src/modules/alpha/routes.ts',
      "import type { Row } from './repository.ts';",
      'alpha/routes → alpha/repository',
    ],
    [
      'a module index importing platform',
      'apps/api/src/modules/alpha/index.ts',
      "import type { T } from '../../platform/http/types.ts';",
      'alpha/index → platform/http',
    ],
    [
      'a reverse import',
      'apps/api/src/modules/alpha/repository.ts',
      "import { s } from './service.ts';",
      'alpha/repository → alpha/service',
    ],
    [
      'a deep import into another module',
      'apps/api/src/modules/alpha/service.ts',
      "import { s } from '../beta/service/index.ts';",
      'alpha/service → beta/service',
    ],
    [
      'routes using another module',
      'apps/api/src/modules/alpha/routes.ts',
      "import { b } from '../beta/index.ts';",
      'alpha/routes → beta/index',
    ],
    [
      'a service using the database directly',
      'apps/api/src/modules/alpha/service.ts',
      "import { db } from '../../platform/db/client.ts';",
      'alpha/service → platform/db',
    ],
    [
      'platform importing a module',
      'apps/api/src/platform/http/types.ts',
      "import { a } from '../../modules/alpha/index.ts';",
      'platform/http → alpha/index',
    ],
    [
      'a model importing platform',
      'apps/api/src/modules/alpha/model.ts',
      "import type { T } from '../../platform/http/types.ts';",
      'alpha/model → platform/http',
    ],
    [
      'a test reaching into another module',
      'apps/api/src/modules/alpha/service.test.ts',
      "import { s } from '../beta/service/index.ts';",
      'test of alpha → beta/service',
    ],
    [
      'a test importing the Worker entry',
      'apps/api/src/app.test.ts',
      "import w from './index.ts';",
      'test → entry-index',
    ],
  ];

  it.each(holes)('rejects %s', (_label, file, source, edge) => {
    expect(check({ [file]: source })).toEqual([
      `${file} → ${source.match(/'([^']+)'/)?.[1]}: import not allowed: ${edge} (D-062)`,
    ]);
  });

  it('rejects testing/ from runtime code and test files as import targets', () => {
    expect(
      check({
        'apps/api/src/modules/alpha/routes.ts': "import { f } from '../../testing/fixtures.ts';",
        'apps/api/src/modules/alpha/service.ts': "import { x } from './service.test.ts';",
      }),
    ).toEqual([
      'apps/api/src/modules/alpha/routes.ts → ../../testing/fixtures.ts: testing/ is imported only by tests (D-062)',
      'apps/api/src/modules/alpha/service.ts → ./service.test.ts: test files are never imported (D-062)',
    ]);
  });

  it('detects cycles between modules', () => {
    expect(
      check({
        'apps/api/src/modules/beta/service/helpers.ts': "import { a } from '../../alpha/index.ts';",
      }),
    ).toEqual(['apps/api/src/modules: module cycle: alpha → beta → alpha (D-062)']);
  });
});

describe('specifiers', () => {
  it.each([
    [
      'a relative path into another project',
      "import { x } from '../../../packages/shared/src/x.ts';",
      'relative import leaves the project (import packages by name)',
    ],
    [
      'a missing file',
      "import { x } from './missing.ts';",
      'relative import does not name an existing file (with its extension)',
    ],
    ['a path alias', "import { x } from '@/x';", 'path aliases and absolute paths are not allowed'],
    ['a hash import', "import { x } from '#x';", 'path aliases and absolute paths are not allowed'],
    [
      'a tilde import',
      "import { x } from '~/x';",
      'path aliases and absolute paths are not allowed',
    ],
    [
      'an absolute path',
      "import { x } from '/x.ts';",
      'path aliases and absolute paths are not allowed',
    ],
    [
      'a drive path',
      "import { x } from 'C:/x.ts';",
      'path aliases and absolute paths are not allowed',
    ],
    [
      'a Node built-in',
      "import { x } from 'node:fs';",
      'Node built-ins are not allowed in runtime source',
    ],
    [
      'cloudflare:workers outside the entry',
      "import { env } from 'cloudflare:workers';",
      'only the Worker entry (and tests) may import cloudflare:*',
    ],
    [
      'an undeclared package',
      "import { z } from 'zod/mini';",
      'package zod is not declared in apps/api/package.json',
    ],
    [
      'a root dev dependency outside tests',
      "import { it } from 'vitest';",
      'package vitest is not declared in apps/api/package.json',
    ],
    [
      'an unexported workspace subpath',
      "import { x } from '@dar-alwaqar/shared/src/x.ts';",
      '@dar-alwaqar/shared does not export ./src/x.ts',
    ],
  ])('rejects %s', (_label, source, rule) => {
    const file = 'apps/api/src/platform/http/types.ts';
    expect(check({ [file]: source })).toEqual([
      `${file} → ${source.match(/'([^']+)'/)?.[1]}: ${rule} (D-062)`,
    ]);
  });

  it('rejects a project importing an app, even when declared', () => {
    expect(check({ 'apps/web/src/main.ts': "import x from '@dar-alwaqar/api';" })).toEqual([
      'apps/web/src/main.ts → @dar-alwaqar/api: apps are never imported by other projects (D-062)',
    ]);
  });

  it('reports scanner errors with their line', () => {
    expect(check({ 'packages/shared/src/x.ts': "\nconst m = require('x');" })).toEqual([
      'packages/shared/src/x.ts → line 2: require() is not allowed (D-062)',
    ]);
  });
});

describe('helpers', () => {
  it('classifies layer folders and rejects unknown module files', () => {
    expect(classifyApi('modules/a/service/x/y.ts')).toEqual({
      kind: 'layer',
      module: 'a',
      layer: 'service',
    });
    expect(classifyApi('modules/a/other/x.ts')).toBeUndefined();
    expect(classifyApi('testing')).toBeUndefined();
  });

  it('lets platform/http and testing name platform/db, but no other platform area (D-072)', () => {
    const db = { kind: 'platform', area: 'db' } as const;
    expect(apiEdgeAllowed({ kind: 'platform', area: 'http' }, db)).toBe(true);
    expect(apiEdgeAllowed({ kind: 'testing' }, db)).toBe(true);
    expect(apiEdgeAllowed({ kind: 'platform', area: 'config' }, db)).toBe(false);
  });

  it('lets testing/*.setup.ts import cloudflare:test, and no other testing file', () => {
    const source = "import { applyD1Migrations } from 'cloudflare:test';";
    expect(check({ 'apps/api/src/testing/apply-migrations.setup.ts': source })).toEqual([]);
    expect(check({ 'apps/api/src/testing/helpers.ts': source })).toEqual([
      'apps/api/src/testing/helpers.ts → cloudflare:test: only the Worker entry (and tests) may import cloudflare:* (D-062)',
    ]);
  });

  it('lets testing/*.workerd.ts import cloudflare:workers and the app, and no other testing file (D-084)', () => {
    const source =
      "import { env } from 'cloudflare:workers';\nimport { createApp } from '../app.ts';";
    expect(check({ 'apps/api/src/testing/fixture.workerd.ts': source })).toEqual([]);
    expect(check({ 'apps/api/src/testing/fixture.ts': source })).toEqual([
      'apps/api/src/testing/fixture.ts → cloudflare:workers: only the Worker entry (and tests) may import cloudflare:* (D-062)',
      'apps/api/src/testing/fixture.ts → ../app.ts: import not allowed: testing → entry-app (D-062)',
    ]);
    expect(classifyApi('testing/fixture.workerd.ts')).toEqual({ kind: 'testing', workerd: true });
    expect(classifyApi('testing/fixture.ts')).toEqual({ kind: 'testing' });
    expect(
      apiEdgeAllowed({ kind: 'testing', workerd: true }, { kind: 'platform', area: 'db' }),
    ).toBe(true);
  });

  it('lets a testing helper import another testing helper, but nothing else outside tests', () => {
    expect(
      check({
        'apps/api/src/testing/a.ts': "import { x } from './b.ts';",
        'apps/api/src/testing/b.ts': 'export const x = 1;',
      }),
    ).toEqual([]);
    expect(
      check({
        'apps/api/src/platform/http/a.ts': "import { x } from '../../testing/b.ts';",
        'apps/api/src/testing/b.ts': 'export const x = 1;',
      }),
    ).toEqual([
      'apps/api/src/platform/http/a.ts → ../../testing/b.ts: testing/ is imported only by tests (D-062)',
    ]);
  });

  it('lets platform/db use itself, and testing use module entries', () => {
    expect(apiEdgeAllowed({ kind: 'platform', area: 'db' }, { kind: 'platform', area: 'db' })).toBe(
      true,
    );
    expect(apiEdgeAllowed({ kind: 'testing' }, { kind: 'module-index', module: 'a' })).toBe(true);
    expect(apiEdgeAllowed({ kind: 'testing' }, { kind: 'entry-app' })).toBe(false);
  });

  it('lets platform/erasure name platform/db, and no other platform area gains it (D-089)', () => {
    const db = { kind: 'platform', area: 'db' } as const;
    expect(apiEdgeAllowed({ kind: 'platform', area: 'erasure' }, db)).toBe(true);
    for (const area of ['config', 'crypto', 'observability', 'ratelimit', 'audit']) {
      expect(apiEdgeAllowed({ kind: 'platform', area }, db), area).toBe(false);
    }
    expect(
      check({
        'apps/api/src/platform/erasure/participant.ts': "import type { S } from '../db/client.ts';",
      }),
    ).toEqual([]);
  });

  it('knows the two test-support files of a module, by exact name (D-089)', () => {
    expect(classifyApi('modules/a/access.cases.ts')).toEqual({
      kind: 'test-support',
      module: 'a',
    });
    expect(classifyApi('modules/a/erasure.fixture.workerd.ts')).toEqual({
      kind: 'test-support',
      module: 'a',
      workerd: true,
    });
    expect(classifyApi('modules/a/other.cases.ts')).toBeUndefined();
    expect(classifyApi('modules/a/erasure.fixture.ts')).toBeUndefined();
    expect(classifyApi('modules/a/sub/access.cases.ts')).toBeUndefined();
  });

  it('lets only tests and testing/ import a test-support file (D-089)', () => {
    const cases = 'apps/api/src/modules/alpha/access.cases.ts';
    expect(
      check({
        [cases]: 'export const x = 1;',
        'apps/api/src/route-inventory.test.ts':
          "import { x } from './modules/alpha/access.cases.ts';",
        'apps/api/src/testing/runner.ts': "import { x } from '../modules/alpha/access.cases.ts';",
      }),
    ).toEqual([]);
    for (const [importer, specifier] of [
      ['apps/api/src/modules/alpha/service.ts', './access.cases.ts'],
      ['apps/api/src/modules/alpha/routes.ts', './access.cases.ts'],
      ['apps/api/src/modules/alpha/index.ts', './access.cases.ts'],
      ['apps/api/src/modules/beta/service/helpers.ts', '../../alpha/access.cases.ts'],
      ['apps/api/src/platform/http/types.ts', '../../modules/alpha/access.cases.ts'],
      ['apps/api/src/app.ts', './modules/alpha/access.cases.ts'],
    ] as const) {
      const violations = check({
        [cases]: 'export const x = 1;',
        [importer]: `import { x } from '${specifier}';`,
      });
      expect(
        violations.some((line) => line.includes(`${specifier}: import not allowed`)),
        importer,
      ).toBe(true);
    }
  });

  it('gives a test-support file the same reach as a test helper, and the workerd one cloudflare:*', () => {
    const fixture = 'apps/api/src/modules/alpha/erasure.fixture.workerd.ts';
    const source = [
      "import { env } from 'cloudflare:workers';",
      "import { m } from './model.ts';",
      "import { s } from './index.ts';",
      "import { t } from '../../testing/fixtures.ts';",
      "import { d } from '../../platform/db/client.ts';",
      "import { b } from '../beta/index.ts';",
    ].join('\n');
    // A fixture may use its own layers, any module's entry, testing/ and platform.
    expect(check({ [fixture]: source })).toEqual([]);
    expect(
      check({
        'apps/api/src/modules/alpha/access.cases.ts': "import { env } from 'cloudflare:workers';",
      }),
    ).toEqual([
      'apps/api/src/modules/alpha/access.cases.ts → cloudflare:workers: only the Worker entry (and tests) may import cloudflare:* (D-062)',
    ]);
    expect(
      apiEdgeAllowed(
        { kind: 'test-support', module: 'a', workerd: true },
        { kind: 'layer', module: 'b', layer: 'model' },
      ),
    ).toBe(false);
    expect(apiEdgeAllowed({ kind: 'test-support', module: 'a' }, { kind: 'entry-app' })).toBe(
      false,
    );
    expect(
      apiEdgeAllowed({ kind: 'test-support', module: 'a', workerd: true }, { kind: 'entry-app' }),
    ).toBe(true);
  });

  it('lets a testing/ helper (the access-matrix runner) use Vitest, and nothing else outside tests (D-089)', () => {
    const source = "import { it } from 'vitest';";
    expect(check({ 'apps/api/src/testing/runner.workerd.ts': source })).toEqual([]);
    for (const file of [
      'apps/api/src/modules/alpha/access.cases.ts',
      'apps/api/src/modules/alpha/service.ts',
      'apps/api/src/platform/http/types.ts',
    ]) {
      expect(check({ [file]: source }), file).toEqual([
        `${file} → vitest: package vitest is not declared in apps/api/package.json (D-062)`,
      ]);
    }
  });

  it('reports each cycle once', () => {
    const edges = new Map([
      ['a', new Set(['b'])],
      ['b', new Set(['c', 'a'])],
      ['c', new Set(['a'])],
    ]);
    expect(moduleCycles(edges)).toEqual(['a → b → c → a', 'a → b → a']);
  });
});

describe('the jobs Worker (D-108)', () => {
  const JOBS = {
    'apps/api/src/jobs.ts':
      "import { env } from 'cloudflare:workers';\nimport { j } from './modules/alpha/jobs.ts';\nimport { age } from './platform/crypto/age.ts';",
    'apps/api/src/modules/alpha/jobs.ts': "import { s } from './service.ts';",
    'apps/api/src/platform/crypto/age.ts': '',
  };

  it('accepts its entry and a module entry of its own', () => {
    expect(check(JOBS)).toEqual([]);
  });

  it.each([
    [
      'the app',
      'apps/api/src/jobs.ts',
      "import { createApp } from './app.ts';",
      'entry-jobs → entry-app',
    ],
    [
      "a module's API entry",
      'apps/api/src/jobs.ts',
      "import { a } from './modules/alpha/index.ts';",
      'entry-jobs → alpha/index',
    ],
    [
      'the routes from the module entry',
      'apps/api/src/modules/alpha/jobs.ts',
      "import { r } from './routes.ts';",
      'alpha/jobs → alpha/routes',
    ],
    [
      'the encryption from the API',
      'apps/api/src/index.ts',
      "import { age } from './platform/crypto/age.ts';",
      'only jobs.ts may import platform/crypto/age.ts',
    ],
    [
      'the library anywhere else',
      'apps/api/src/modules/alpha/service.ts',
      "import { Encrypter } from 'age-encryption';",
      'only platform/crypto/age.ts may import age-encryption',
    ],
  ])('refuses %s', (_, file, source, rule) => {
    expect(check({ ...JOBS, [file]: source }).join('\n')).toContain(rule);
  });
});

it("lets only the jobs entry's own test import it (D-108)", () => {
  const entry = { 'apps/api/src/jobs.ts': '' };
  const source = "import worker from './jobs.ts';";
  expect(check({ ...entry, 'apps/api/src/jobs.test.ts': source })).toEqual([]);
  expect(check({ ...entry, 'apps/api/src/other.test.ts': source }).join('\n')).toContain(
    'test → entry-jobs',
  );
});
