import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { evaluateEntry, formatResult, gzipSize, initialJsFiles, type Manifest } from './budgets.ts';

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
    expect(formatResult(result)).toMatch(/^OK {3}index\.html: initial JS \d+\.\d KB gzip/);
  });

  it('fails when the gzip total exceeds the budget', () => {
    const result = evaluateEntry(manifest, 'index.html', 1_000, readFile);
    expect(result.ok).toBe(false);
    expect(formatResult(result)).toMatch(/^FAIL index\.html/);
  });
});
