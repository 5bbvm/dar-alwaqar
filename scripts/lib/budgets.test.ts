import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  evaluateEntry,
  evaluatePath,
  evaluateRole,
  evaluateWorkerBundle,
  formatResult,
  gzipSize,
  initialJsFiles,
  isolationProblems,
  lazyJsFiles,
  type Manifest,
  type ModuleMap,
  placementProblems,
  type RoleBudget,
  roleChunks,
  roleFiles,
  workerBundleFiles,
} from './budgets.ts';

const manifest: Manifest = {
  'index.html': {
    file: 'assets/index.js',
    isEntry: true,
    imports: ['_vendor.js', '_shared.js'],
    dynamicImports: ['src/admin.ts'],
  },
  '_vendor.js': { file: 'assets/vendor.js', imports: ['_shared.js'] },
  '_shared.js': { file: 'assets/shared.js', imports: ['_vendor.js'] },
  'src/admin.ts': { file: 'assets/admin.js' },
  'style.css': { file: 'assets/style.css' },
};

describe('initialJsFiles', () => {
  it('includes the entry and its static imports transitively, once each, despite cycles', () => {
    expect(initialJsFiles(manifest, 'index.html').sort()).toEqual([
      'assets/index.js',
      'assets/shared.js',
      'assets/vendor.js',
    ]);
  });

  it('excludes dynamic imports, which load after the entry runs', () => {
    expect(initialJsFiles(manifest, 'index.html')).not.toContain('assets/admin.js');
  });

  it('excludes non-JavaScript files', () => {
    const withCss: Manifest = { 'a.html': { file: 'assets/a.css' } };
    expect(initialJsFiles(withCss, 'a.html')).toEqual([]);
  });

  it('fails when the entry is missing', () => {
    expect(() => initialJsFiles(manifest, 'missing.html')).toThrow(/not in the Vite manifest/);
  });

  it('fails when an imported chunk is missing', () => {
    const broken: Manifest = { 'a.html': { file: 'a.js', imports: ['_gone.js'] } };
    expect(() => initialJsFiles(broken, 'a.html')).toThrow(/_gone\.js/);
  });
});

describe('gzipSize', () => {
  it('measures compressed size, smaller than the input for repetitive content', () => {
    const content = new TextEncoder().encode('a'.repeat(10_000));
    expect(gzipSize(content)).toBeGreaterThan(0);
    expect(gzipSize(content)).toBeLessThan(200);
  });
});

describe('evaluateEntry', () => {
  const sizes: Record<string, number> = {
    'assets/index.js': 1,
    'assets/vendor.js': 2,
    'assets/shared.js': 3,
  };
  // Random bytes do not compress, so gzip size tracks the file size closely.
  const readFile = (file: string): Uint8Array => randomBytes((sizes[file] ?? 0) * 1000);

  it('passes when the gzip total is within budget', () => {
    const result = evaluateEntry(manifest, 'index.html', 100_000, readFile);
    expect(result.ok).toBe(true);
    expect(result.gzipBytes).toBeGreaterThan(5_000);
    expect(formatResult(result)).toMatch(/^OK {3}index\.html: \d+\.\d KB gzip/);
  });

  it('fails when the gzip total exceeds the budget', () => {
    const result = evaluateEntry(manifest, 'index.html', 1_000, readFile);
    expect(result.ok).toBe(false);
    expect(formatResult(result)).toMatch(/^FAIL index\.html/);
  });
});

describe('evaluateWorkerBundle', () => {
  const content: Record<string, Uint8Array> = {
    'index.js': new TextEncoder().encode('x'.repeat(5000)),
    'argon2.wasm': new Uint8Array(2000).map((_, index) => (index * 7919) % 251),
    'index.js.map': new Uint8Array(100_000),
    'README.md': new Uint8Array(10),
  };
  const read = (file: string): Uint8Array => content[file] ?? new Uint8Array();

  it('counts code and wasm, never source maps or other files', () => {
    expect(workerBundleFiles(Object.keys(content))).toEqual(['argon2.wasm', 'index.js']);
  });

  it('passes within the cap and fails above it', () => {
    const files = Object.keys(content);
    const result = evaluateWorkerBundle('api', files, 100_000, read);
    expect(result.ok).toBe(true);
    expect(result.gzipBytes).toBe(gzipSize(read('index.js')) + gzipSize(read('argon2.wasm')));
    expect(evaluateWorkerBundle('api', files, 10, read).ok).toBe(false);
  });

  it('fails when the bundle has no code', () => {
    expect(() => evaluateWorkerBundle('api', ['README.md'], 1, read)).toThrow(
      'api: the bundle has no code files.',
    );
  });
});

/** An app with an entry, a shared shell chunk and two role layouts that load a sheets chunk. */
const app: Manifest = {
  'index.html': {
    file: 'assets/index.js',
    isEntry: true,
    imports: ['_vendor.js'],
    dynamicImports: ['src/roles/admin/layout.tsx', 'src/roles/parent/layout.tsx'],
  },
  '_vendor.js': { file: 'assets/vendor.js' },
  '_shell.js': { file: 'assets/shell.js', imports: ['index.html'], dynamicImports: ['_sheets.js'] },
  '_sheets.js': { file: 'assets/sheets.js' },
  'src/roles/admin/layout.tsx': { file: 'assets/admin.js', imports: ['_shell.js', 'index.html'] },
  'src/roles/parent/layout.tsx': { file: 'assets/parent.js', imports: ['_shell.js'] },
};
const ROLES: RoleBudget[] = [
  { role: 'admin', layout: 'src/roles/admin/layout.tsx', maxBytes: 150_000 },
  { role: 'parent', layout: 'src/roles/parent/layout.tsx', maxBytes: 100_000 },
];

describe('roleFiles (T0.7 plan P4.1)', () => {
  it('is the entry’s first load plus the layout’s static closure, without the lazy sheets', () => {
    expect(roleFiles(app, 'index.html', 'src/roles/parent/layout.tsx').sort()).toEqual([
      'assets/index.js',
      'assets/parent.js',
      'assets/shell.js',
      'assets/vendor.js',
    ]);
  });

  it('sums the role path against its budget', () => {
    const sizes: Record<string, number> = { 'assets/index.js': 100, 'assets/vendor.js': 100 };
    const read = (file: string) => randomBytes(sizes[file] ?? 10);
    const result = evaluateRole(app, 'index.html', ROLES[1] as RoleBudget, read);
    expect(result.entry).toBe('role parent');
    expect(result.files).toHaveLength(4);
    expect(result.ok).toBe(true);
    expect(
      evaluateRole(app, 'index.html', { ...(ROLES[1] as RoleBudget), maxBytes: 10 }, read).ok,
    ).toBe(false);
  });
});

describe('lazyJsFiles', () => {
  it('lists every chunk outside the entry’s first load', () => {
    expect(lazyJsFiles(app, 'index.html')).toEqual([
      'assets/admin.js',
      'assets/parent.js',
      'assets/sheets.js',
      'assets/shell.js',
    ]);
  });
});

const modules: ModuleMap = {
  'assets/index.js': ['src/main.tsx'],
  'assets/vendor.js': [],
  'assets/shell.js': ['src/features/shell/role-shell.tsx'],
  'assets/sheets.js': ['src/features/shell/sheets.tsx'],
  'assets/admin.js': ['src/roles/admin/layout.tsx'],
  'assets/parent.js': ['src/roles/parent/layout.tsx'],
};

describe('roleChunks (plan S15)', () => {
  it('finds every chunk holding a module of the role’s folder, and only that role’s', () => {
    const hoisted = { ...modules, 'assets/shell.js': ['src/roles/admin/rail.tsx'] };
    expect(roleChunks(hoisted, 'src/roles/admin/layout.tsx')).toEqual([
      'assets/admin.js',
      'assets/shell.js',
    ]);
    expect(roleChunks(hoisted, 'src/roles/parent/layout.tsx')).toEqual(['assets/parent.js']);
  });
});

describe('isolationProblems (design V8, plan S15)', () => {
  const check = (m: Manifest, map: ModuleMap, sw = '', roles = ROLES) =>
    isolationProblems(m, map, 'index.html', roles, sw);

  it('passes when each role’s code loads only for that role and nothing is precached', () => {
    expect(check(app, modules, 'precache ["/","/assets/index.js"]')).toEqual([]);
  });

  it('fails when admin code is hoisted into a chunk another role loads', () => {
    const hoisted = { ...modules, 'assets/shell.js': ['src/roles/admin/rail.tsx'] };
    expect(check(app, hoisted)).toEqual([
      "role admin: assets/shell.js is in role parent's first load",
    ]);
  });

  it('fails when a role’s layout reaches another role, the entry or the precache', () => {
    const leaky: Manifest = {
      ...app,
      'src/roles/parent/layout.tsx': {
        file: 'assets/parent.js',
        imports: ['src/roles/admin/layout.tsx'],
      },
    };
    expect(check(leaky, modules, '"/assets/admin.js"')).toEqual([
      "role admin: assets/admin.js is in role parent's first load",
      'role admin: assets/admin.js is precached',
    ]);
    const inEntry: Manifest = {
      ...app,
      'index.html': {
        file: 'assets/index.js',
        isEntry: true,
        imports: ['src/roles/parent/layout.tsx'],
      },
    };
    expect(check(inEntry, modules)).toContain(
      "role parent: assets/parent.js is in the entry's first load",
    );
  });

  it('fails when a layout is missing from the manifest or the module map', () => {
    const roles = [
      ...ROLES,
      { role: 'teacher', layout: 'src/roles/teacher/layout.tsx', maxBytes: 1 },
    ];
    expect(check(app, modules, '', roles)).toEqual([
      'role teacher: src/roles/teacher/layout.tsx is not in the Vite manifest',
    ]);
    const { 'assets/admin.js': _, ...unmapped } = modules;
    expect(check(app, unmapped)).toEqual(['role admin: its layout chunk is not in the module map']);
  });
});

describe('the admin sign-in path and the QR library placement (T0.7b)', () => {
  const signIn: Manifest = {
    ...app,
    'src/roles/admin/sign-in/entry.tsx': { file: 'assets/entry.js', imports: ['_qr-step.js'] },
    '_qr-step.js': { file: 'assets/qr-step.js' },
  };
  const placed = [{ package: 'lean-qr', chunk: 'src/roles/admin/sign-in/entry.tsx' }];

  it('sums the entry and the sign-in chunk’s closure against the path’s cap', () => {
    const read = (file: string) => randomBytes(file === 'assets/qr-step.js' ? 400 : 10);
    const budget = {
      name: 'admin sign-in',
      chunk: 'src/roles/admin/sign-in/entry.tsx',
      maxBytes: 10_000,
    };
    const result = evaluatePath(signIn, 'index.html', budget, read);
    expect(result.entry).toBe('path admin sign-in');
    expect(result.files.sort()).toEqual([
      'assets/entry.js',
      'assets/index.js',
      'assets/qr-step.js',
      'assets/vendor.js',
    ]);
    expect(result.ok).toBe(true);
    expect(evaluatePath(signIn, 'index.html', { ...budget, maxBytes: 100 }, read).ok).toBe(false);
  });

  it('passes only when the library is in its chunk and nowhere else', () => {
    const inPlace = { 'assets/entry.js': ['src/roles/admin/sign-in/qr.tsx', 'npm:lean-qr'] };
    expect(placementProblems(signIn, inPlace, placed)).toEqual([]);
    expect(placementProblems(signIn, { 'assets/vendor.js': ['npm:lean-qr'] }, placed)).toEqual([
      'lean-qr: not in assets/entry.js',
      'lean-qr: also in assets/vendor.js',
    ]);
    expect(placementProblems(app, inPlace, placed)).toEqual([
      'lean-qr: src/roles/admin/sign-in/entry.tsx is not in the Vite manifest',
    ]);
  });
});
