// The agreed structure, enforced (D-062, ARCHITECTURE §Code structure). Pure: the CLI supplies the
// files and package manifests. Rules are an allowlist: any edge not explicitly allowed is denied.
import { posix } from 'node:path';
import { checkDeployPlace, isDeployPlace } from './architecture-deploy.ts';
import {
  classifyWeb,
  describeWeb,
  roleOnlyFiles,
  SW_SHARED_FILE,
  type WebPlace,
  webAssetAllowed,
  webEdgeAllowed,
  webPackageAllowed,
} from './architecture-web.ts';
import { scanImports } from './import-scan.ts';

export interface Project {
  /** Repository-relative directory, e.g. `apps/api`. */
  readonly dir: string;
  readonly name: string;
  /**
   * Names any file may import: dependencies and peerDependencies, plus devDependencies except in
   * the web app, whose runtime code is shipped (D-100).
   */
  readonly dependencies: ReadonlySet<string>;
  /** devDependencies, which tests and testing helpers may also import. */
  readonly devDependencies?: ReadonlySet<string>;
  /** Subpaths the project exports (`.`, `./x`), for workspace packages. */
  readonly exports: ReadonlySet<string>;
  /** `api` and `web`: the full structure (D-062, D-100); `imports`: the import rules only. */
  readonly structure: 'api' | 'web' | 'imports';
}

export interface Violation {
  readonly file: string;
  readonly specifier: string;
  readonly rule: string;
}

export interface ArchitectureInput {
  readonly projects: readonly Project[];
  /** Repository-relative POSIX paths of every file under a project's `src` (and under
   * `apps/api/migrations`), with contents. */
  readonly files: ReadonlyMap<string, string>;
  /** Root devDependencies, which test files may also use (Vitest lives at the root). */
  readonly rootDevDependencies: ReadonlySet<string>;
  /** Paths that are symbolic links, in the folders read without following links (D-105). */
  readonly links?: ReadonlySet<string>;
}

type Layer = 'routes' | 'service' | 'repository' | 'model';
const LAYERS: readonly Layer[] = ['routes', 'service', 'repository', 'model'];

/** Where a file under `apps/api/src` sits. */
export type ApiPlace =
  | { readonly kind: 'entry-index' }
  | { readonly kind: 'entry-app' }
  // The jobs Worker's entry, and a module's entry for it (D-108): neither may reach the routes.
  | { readonly kind: 'entry-jobs' }
  | { readonly kind: 'module-jobs'; readonly module: string }
  | { readonly kind: 'platform'; readonly area: string }
  | { readonly kind: 'module-index'; readonly module: string }
  | { readonly kind: 'layer'; readonly module: string; readonly layer: Layer }
  // `workerd`: a `*.workerd.ts` helper, which builds on the Workers runtime (D-084).
  | { readonly kind: 'testing'; readonly workerd?: true }
  // A module's test-support file (D-089): access cases, or an erasure fixture. Imported only by
  // tests and `testing/`; `workerd` marks the fixture, which builds on the Workers runtime.
  | { readonly kind: 'test-support'; readonly module: string; readonly workerd?: true };

const TEST_FILE = /\.test\.tsx?$/;
/** Vitest setup files under `testing/`, which may import `cloudflare:*` like tests (D-072). */
const SETUP_FILE = /^testing\/[a-z0-9-]+\.setup\.ts$/;
/** Workers-runtime test helpers under `testing/`: `cloudflare:*` and the app, like tests (D-084). */
const WORKERD_FILE = /^testing\/[a-z0-9-]+\.workerd\.ts$/;
/** The two kinds of test-support file a module may hold, by exact name (D-089). */
const ACCESS_CASES_FILE = 'access.cases.ts';
const ERASURE_FIXTURE_FILE = 'erasure.fixture.workerd.ts';
/** A module's erasure fixture builds on the Workers runtime, like a `testing/*.workerd.ts` helper. */
const MODULE_WORKERD_FILE = /^modules\/[a-z][a-z0-9-]*\/erasure\.fixture\.workerd\.ts$/;
/** What `apps/api/migrations/` may hold (D-072): migrations, the lock and a README, no folders. */
const MIGRATIONS_DIR = 'apps/api/migrations/';
const MIGRATION_ENTRY = /^(?:\d{4}_[a-z0-9_]+\.sql|migrations\.lock\.json|README\.md)$/;
const CODE_EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/;

/** Classifies a non-test path relative to `apps/api/src`; undefined means "not a known place". */
export function classifyApi(relative: string): ApiPlace | undefined {
  if (relative === 'index.ts') return { kind: 'entry-index' };
  if (relative === 'app.ts') return { kind: 'entry-app' };
  if (relative === 'jobs.ts') return { kind: 'entry-jobs' };
  const parts = relative.split('/');
  const [top, second, third] = parts;
  if (top === 'platform' && second !== undefined && parts.length >= 3) {
    return { kind: 'platform', area: second };
  }
  if (top === 'testing' && parts.length >= 2) {
    return WORKERD_FILE.test(relative) ? { kind: 'testing', workerd: true } : { kind: 'testing' };
  }
  if (top === 'modules' && second !== undefined && /^[a-z][a-z0-9-]*$/.test(second)) {
    if (parts.length === 3 && third === 'index.ts') return { kind: 'module-index', module: second };
    if (parts.length === 3 && third === 'jobs.ts') return { kind: 'module-jobs', module: second };
    if (parts.length === 3 && third === ACCESS_CASES_FILE) {
      return { kind: 'test-support', module: second };
    }
    if (parts.length === 3 && third === ERASURE_FIXTURE_FILE) {
      return { kind: 'test-support', module: second, workerd: true };
    }
    const layerName = parts.length === 3 ? third?.replace(/\.ts$/, '') : third;
    const layer = LAYERS.find((candidate) => candidate === layerName);
    if (layer !== undefined) {
      return { kind: 'layer', module: second, layer };
    }
  }
  return undefined;
}

/** For a test file, the module whose internals it may import (if any), or why it is misplaced. */
function classifyApiTest(relative: string): { module: string | null } | undefined {
  const parts = relative.split('/');
  if (parts.length === 1) return { module: null };
  const [top, second] = parts;
  if (top === 'modules' && second !== undefined && parts.length >= 3) return { module: second };
  if (top === 'platform' && parts.length >= 3) return { module: null };
  if (top === 'testing' && parts.length >= 2) return { module: null };
  return undefined;
}

const LAYER_TARGETS: { readonly [K in Layer]: readonly Layer[] } = {
  routes: ['routes', 'service', 'model'],
  service: ['service', 'repository', 'model'],
  repository: ['repository', 'model'],
  model: ['model'],
};

/** Whether a non-test API file at `from` may import the API file at `to` (D-062 matrix). */
export function apiEdgeAllowed(from: ApiPlace, to: ApiPlace): boolean {
  switch (from.kind) {
    case 'entry-index':
      return to.kind === 'entry-app' || to.kind === 'platform';
    case 'entry-app':
      return to.kind === 'module-index' || to.kind === 'platform';
    case 'entry-jobs':
      return to.kind === 'module-jobs' || to.kind === 'platform';
    case 'module-index':
      return (
        to.kind === 'layer' &&
        to.module === from.module &&
        (to.layer === 'routes' || to.layer === 'service' || to.layer === 'model')
      );
    case 'module-jobs':
      return (
        to.kind === 'layer' &&
        to.module === from.module &&
        (to.layer === 'service' || to.layer === 'model')
      );
    case 'layer': {
      if (from.layer === 'model')
        return to.kind === 'layer' && to.module === from.module && to.layer === 'model';
      if (to.kind === 'platform') return to.area !== 'db' || from.layer === 'repository';
      if (to.kind === 'module-index') return from.layer === 'service' && to.module !== from.module;
      return (
        to.kind === 'layer' &&
        to.module === from.module &&
        LAYER_TARGETS[from.layer].includes(to.layer)
      );
    }
    case 'platform':
      // platform/http names the Database type in AppDeps, the services handed to modules (D-072);
      // platform/erasure names `SqlStatement` in the participant port (D-089).
      return (
        to.kind === 'platform' &&
        (to.area !== 'db' || from.area === 'db' || from.area === 'http' || from.area === 'erasure')
      );
    case 'testing':
      return (
        to.kind === 'testing' ||
        to.kind === 'test-support' ||
        to.kind === 'platform' ||
        to.kind === 'module-index' ||
        (to.kind === 'entry-app' && from.workerd === true)
      );
    case 'test-support':
      return (
        to.kind === 'testing' ||
        to.kind === 'platform' ||
        to.kind === 'module-index' ||
        (to.kind === 'layer' && to.module === from.module) ||
        (to.kind === 'entry-app' && from.workerd === true)
      );
  }
}

/**
 * A test may import its own module, any module's entry, testing, the app, and platform; the jobs entry
 * only its own test, which runs in that Worker's configuration (D-108).
 */
function apiTestEdgeAllowed(owner: string | null, to: ApiPlace, from: string): boolean {
  if (to.kind === 'layer') return to.module === owner;
  if (to.kind === 'entry-jobs') return from === 'jobs.test.ts';
  return to.kind !== 'entry-index';
}

/** A package one file wraps, and the one entry that may use the wrapper (D-108). */
const WRAPPED_PACKAGES: Readonly<
  Record<string, { readonly wrapper: string; readonly user: string }>
> = { 'age-encryption': { wrapper: 'platform/crypto/age.ts', user: 'jobs.ts' } };

const packageName = (specifier: string): string => {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
};

/** Detects cycles in the module graph; returns each cycle once, as `a → b → a`. */
export function moduleCycles(edges: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const cycles: string[] = [];
  const seen = new Set<string>();
  const visit = (node: string, path: readonly string[]): void => {
    const at = path.indexOf(node);
    if (at !== -1) {
      const cycle = [...path.slice(at), node];
      const key = [...cycle.slice(0, -1)].sort().join(',');
      if (!seen.has(key)) {
        seen.add(key);
        cycles.push(cycle.join(' → '));
      }
      return;
    }
    for (const next of edges.get(node) ?? []) visit(next, [...path, node]);
  };
  for (const node of [...edges.keys()].sort()) visit(node, []);
  return cycles;
}

/** The web app's tooling folders (T0.7 plan S14): build scripts, and the end-to-end tests. */
const WEB_TOOLING = ['apps/web/scripts/', 'apps/web/e2e/'] as const;
/** The source files the end-to-end tests may read, to assert the copy: the catalogues (S14, D-117, D-135). */
const CATALOGUE =
  /^apps\/web\/src\/(?:platform\/i18n|features\/[a-z0-9-]+|roles(?:\/[a-z0-9-]+)+)\/strings\.ts$/;
/** Non-code files the build scripts keep: the icons' source drawings. */
const WEB_SCRIPT_ASSET = /^apps\/web\/scripts\/icon\/[a-z0-9-]+\.svg$/;

/**
 * The tooling rules (S14): only TypeScript (and the icon sources), relative imports that stay in
 * their own folder (the end-to-end tests may also read the strings), Node built-ins, and packages
 * the web app or the root declares. Neither folder is shipped, so devDependencies are allowed.
 */
function checkWebTooling(
  file: string,
  source: string,
  input: ArchitectureInput,
  add: (specifier: string, rule: string) => void,
): void {
  const folder = WEB_TOOLING.find((prefix) => file.startsWith(prefix)) as string;
  if (!file.endsWith('.ts')) {
    if (!WEB_SCRIPT_ASSET.test(file)) {
      add('', `only .ts files may sit under ${folder} (and icon/*.svg under apps/web/scripts/)`);
    }
    return;
  }
  const web = input.projects.find((project) => project.dir === 'apps/web');
  const scan = scanImports(source, { jsx: false });
  for (const error of scan.errors) add(`line ${error.line}`, error.message);
  for (const { specifier, kind } of scan.imports) {
    if (kind === 'url') continue; // a file path in Node, as in tests
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const target = posix.normalize(posix.join(posix.dirname(file), specifier));
      const shared = folder === 'apps/web/e2e/' && CATALOGUE.test(target);
      if (!target.startsWith(folder) && !shared) {
        add(specifier, `imports from ${folder} stay in ${folder} (S14)`);
      } else if (!input.files.has(target)) {
        add(specifier, 'relative import does not name an existing file (with its extension)');
      } else if (TEST_FILE.test(target)) {
        add(specifier, 'test files are never imported');
      }
      continue;
    }
    if (specifier.startsWith('node:')) continue;
    if (specifier.startsWith('cloudflare:') || /^(?:[#~/]|@\/|[A-Za-z]:)/.test(specifier)) {
      add(specifier, 'path aliases, absolute paths and cloudflare:* are not allowed');
      continue;
    }
    const name = packageName(specifier);
    const declared =
      web?.dependencies.has(name) === true ||
      web?.devDependencies?.has(name) === true ||
      input.rootDevDependencies.has(name);
    if (!declared) add(specifier, `package ${name} is not declared in apps/web/package.json`);
  }
}

export function checkArchitecture(input: ArchitectureInput): Violation[] {
  const violations: Violation[] = [];
  const moduleEdges = new Map<string, Set<string>>();
  /** The web app's runtime import graph, by path under `src` (T0.7b, D-103). */
  const webGraph = new Map<string, string[]>();
  const workspace = new Map(input.projects.map((project) => [project.name, project]));

  for (const [file, source] of [...input.files].sort(([a], [b]) => a.localeCompare(b))) {
    if (isDeployPlace(file)) {
      checkDeployPlace(file, source, input.files, input.links ?? new Set(), (specifier, rule) => {
        violations.push({ file, specifier, rule });
      });
      continue;
    }
    if (WEB_TOOLING.some((prefix) => file.startsWith(prefix))) {
      checkWebTooling(file, source, input, (specifier, rule) => {
        violations.push({ file, specifier, rule });
      });
      continue;
    }
    if (file.startsWith(MIGRATIONS_DIR)) {
      if (!MIGRATION_ENTRY.test(file.slice(MIGRATIONS_DIR.length))) {
        violations.push({
          file,
          specifier: '',
          rule: 'migrations/ holds only NNNN_name.sql files, migrations.lock.json and README.md',
        });
      }
      continue;
    }
    const project = input.projects.find((candidate) => file.startsWith(`${candidate.dir}/src/`));
    if (project === undefined) continue;
    const add = (specifier: string, rule: string): void => {
      violations.push({ file, specifier, rule });
    };

    const isTsx = file.endsWith('.tsx');
    if (!CODE_EXTENSIONS.test(file)) {
      // Assets are not code. In apps/web only stylesheets in ui/ and the font are allowed (D-100).
      if (
        project.structure === 'web' &&
        !webAssetAllowed(file.slice(`${project.dir}/src/`.length))
      ) {
        add('', 'only ui/*.css and the font in ui/fonts/ may sit under apps/web/src (D-100)');
      }
      continue;
    }
    if (!(file.endsWith('.ts') || (isTsx && project.dir === 'apps/web'))) {
      add('', 'only .ts source files are allowed under src (and .tsx in apps/web)');
      continue;
    }

    const relative = file.slice(`${project.dir}/src/`.length);
    const isTest = TEST_FILE.test(file);
    let place: ApiPlace | undefined;
    let webPlace: WebPlace | undefined;
    let testOwner: string | null = null;
    if (project.structure === 'web') {
      // Tests sit next to their code (D-100), so they are placed like it; their imports are free.
      const placed = classifyWeb(relative);
      if (!isTest) webPlace = placed;
      if (placed === undefined) {
        add('', 'file outside a known place (ARCHITECTURE §Code structure, D-100)');
        continue;
      }
    }
    if (project.structure === 'api') {
      if (isTest) {
        const owner = classifyApiTest(relative);
        if (owner === undefined) {
          add('', 'test file outside a known place');
          continue;
        }
        testOwner = owner.module;
      } else {
        place = classifyApi(relative);
        if (place === undefined) {
          add('', 'file outside a known place (ARCHITECTURE §Code structure)');
          continue;
        }
      }
    }

    const scan = scanImports(source, { jsx: isTsx });
    for (const error of scan.errors) add(`line ${error.line}`, error.message);
    // The service worker may reach this one file, so it must stay a leaf (D-100).
    if (project.structure === 'web' && relative === SW_SHARED_FILE) {
      for (const { specifier } of scan.imports)
        add(specifier, "the service worker's shared file imports nothing");
    }

    for (const { specifier, kind } of scan.imports) {
      // `new URL(…, import.meta.url)` is a file path for Node tests, but Vite bundles it in web
      // runtime code, so there it is checked like an import (D-100).
      if (kind === 'url' && (project.structure !== 'web' || isTest)) continue;
      if (kind === 'url' && specifier === '') {
        add('import.meta.url', "only new URL('<path>', import.meta.url) is allowed");
        continue;
      }
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const target = posix.normalize(posix.join(posix.dirname(file), specifier));
        if (!target.startsWith(`${project.dir}/src/`)) {
          add(specifier, 'relative import leaves the project (import packages by name)');
          continue;
        }
        if (!input.files.has(target)) {
          add(specifier, 'relative import does not name an existing file (with its extension)');
          continue;
        }
        const targetRelative = target.slice(`${project.dir}/src/`.length);
        if (project.structure === 'web') {
          if (TEST_FILE.test(target)) {
            add(specifier, 'test files are never imported');
            continue;
          }
          const to = classifyWeb(targetRelative);
          if (to === undefined || webPlace === undefined) continue; // tests, or reported on the target
          if (webPlace.kind !== 'testing' && to.kind !== 'testing') {
            const targets = webGraph.get(relative) ?? [];
            targets.push(targetRelative);
            webGraph.set(relative, targets);
          }
          if (!webEdgeAllowed(webPlace, to, targetRelative, kind === 'dynamic')) {
            add(specifier, `import not allowed: ${describeWeb(webPlace)} → ${describeWeb(to)}`);
          }
          continue;
        }
        if (project.structure !== 'api') continue;
        if (TEST_FILE.test(target)) {
          add(specifier, 'test files are never imported');
          continue;
        }
        const to = classifyApi(targetRelative);
        if (to === undefined) continue; // reported on the target file itself
        if (
          to.kind === 'testing' &&
          !isTest &&
          place?.kind !== 'testing' &&
          place?.kind !== 'test-support'
        ) {
          add(specifier, 'testing/ is imported only by tests');
          continue;
        }
        const wrapped = Object.values(WRAPPED_PACKAGES).find(
          ({ wrapper }) => wrapper === targetRelative,
        );
        if (wrapped !== undefined && !isTest && relative !== wrapped.user) {
          add(specifier, `only ${wrapped.user} may import ${targetRelative} (D-108)`);
          continue;
        }
        const allowed =
          isTest || place === undefined
            ? apiTestEdgeAllowed(testOwner, to, relative)
            : apiEdgeAllowed(place, to);
        if (!allowed) {
          add(
            specifier,
            `import not allowed: ${describe(place, testOwner)} → ${describe(to, null)}`,
          );
          continue;
        }
        if (!isTest && place?.kind === 'layer' && to.kind === 'module-index') {
          const set = moduleEdges.get(place.module) ?? new Set<string>();
          set.add(to.module);
          moduleEdges.set(place.module, set);
        }
        continue;
      }

      if (specifier.startsWith('cloudflare:')) {
        const entryUse =
          project.structure === 'api' &&
          (place?.kind === 'entry-index' || place?.kind === 'entry-jobs') &&
          specifier === 'cloudflare:workers';
        const testUse =
          project.structure === 'api' &&
          (isTest ||
            SETUP_FILE.test(relative) ||
            WORKERD_FILE.test(relative) ||
            MODULE_WORKERD_FILE.test(relative)) &&
          (specifier === 'cloudflare:workers' || specifier === 'cloudflare:test');
        if (!entryUse && !testUse)
          add(specifier, 'only the Worker entry (and tests) may import cloudflare:*');
        continue;
      }
      if (specifier.startsWith('node:')) {
        if (file.endsWith('.node.test.ts')) continue; // tests that run in Node
        add(specifier, 'Node built-ins are not allowed in runtime source');
        continue;
      }
      if (/^(?:[#~/]|@\/|[A-Za-z]:)/.test(specifier)) {
        add(specifier, 'path aliases and absolute paths are not allowed');
        continue;
      }

      const name = packageName(specifier);
      // Tests, and the helpers under testing/ that register tests (the access-matrix runner), may
      // also use the root devDependencies (Vitest lives at the root).
      const declared =
        project.dependencies.has(name) ||
        ((isTest || place?.kind === 'testing' || webPlace?.kind === 'testing') &&
          (project.devDependencies?.has(name) === true || input.rootDevDependencies.has(name)));
      if (!declared) {
        add(specifier, `package ${name} is not declared in ${project.dir}/package.json`);
        continue;
      }
      const wrapper = WRAPPED_PACKAGES[name]?.wrapper;
      if (project.structure === 'api' && !isTest && wrapper !== undefined && relative !== wrapper) {
        add(specifier, `only ${wrapper} may import ${name} (D-108)`);
        continue;
      }
      if (webPlace !== undefined && !webPackageAllowed(webPlace, name)) {
        add(specifier, `${describeWeb(webPlace)} may not import ${name} (D-100)`);
        continue;
      }
      const target = workspace.get(name);
      if (target !== undefined) {
        if (target.dir.startsWith('apps/')) {
          add(specifier, 'apps are never imported by other projects');
          continue;
        }
        const subpath = specifier === name ? '.' : `.${specifier.slice(name.length)}`;
        if (!target.exports.has(subpath)) add(specifier, `${name} does not export ${subpath}`);
      }
    }
  }

  const webProject = input.projects.find((project) => project.structure === 'web');
  if (webProject !== undefined && webGraph.size > 0) {
    for (const [file, role] of roleOnlyFiles(webGraph)) {
      violations.push({
        file: `${webProject.dir}/src/${file}`,
        specifier: '',
        rule: `only roles/${role}/ reaches this file: move it under roles/${role}/ (D-103)`,
      });
    }
  }

  for (const cycle of moduleCycles(moduleEdges)) {
    violations.push({
      file: 'apps/api/src/modules',
      specifier: '',
      rule: `module cycle: ${cycle}`,
    });
  }
  return violations;
}

function describe(place: ApiPlace | undefined, testOwner: string | null): string {
  if (place === undefined) return `test${testOwner === null ? '' : ` of ${testOwner}`}`;
  switch (place.kind) {
    case 'layer':
      return `${place.module}/${place.layer}`;
    case 'module-index':
      return `${place.module}/index`;
    case 'module-jobs':
      return `${place.module}/jobs`;
    case 'platform':
      return `platform/${place.area}`;
    case 'test-support':
      return `${place.module}/test-support`;
    default:
      return place.kind;
  }
}

export function formatViolation(violation: Violation): string {
  const target = violation.specifier === '' ? '' : ` → ${violation.specifier}`;
  return `${violation.file}${target}: ${violation.rule} (D-062)`;
}
