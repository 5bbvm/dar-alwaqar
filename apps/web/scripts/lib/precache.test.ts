import { describe, expect, it } from 'vitest';
import { precacheList, precacheVersion, type ViteManifest } from './precache.ts';

const MANIFEST: ViteManifest = {
  'index.html': {
    file: 'assets/index-a.js',
    isEntry: true,
    imports: ['_shared-b.js'],
    dynamicImports: ['src/roles/admin/layout.tsx', 'src/roles/parent/layout.tsx'],
    css: ['assets/index-c.css'],
    assets: ['assets/waqar-arabic-400-d.woff2'],
  },
  '_shared-b.js': {
    file: 'assets/shared-b.js',
    imports: ['index.html'],
    css: ['assets/shared-e.css'],
  },
  'src/roles/admin/layout.tsx': {
    file: 'assets/layout-admin.js',
    imports: ['_shared-b.js'],
    css: ['assets/admin.css'],
  },
  'src/roles/parent/layout.tsx': {
    file: 'assets/layout-parent.js',
    dynamicImports: ['_sheets.js'],
  },
  '_sheets.js': { file: 'assets/sheets.js' },
};

describe('precacheList (plan P3.3, V8)', () => {
  it('lists the shell, then the entry’s static closure with its CSS and assets, sorted', () => {
    expect(precacheList(MANIFEST)).toEqual([
      '/',
      '/assets/index-a.js',
      '/assets/index-c.css',
      '/assets/shared-b.js',
      '/assets/shared-e.css',
      '/assets/waqar-arabic-400-d.woff2',
    ]);
  });

  it('never lists a role layout or anything only a dynamic import reaches', () => {
    const list = precacheList(MANIFEST).join(' ');
    expect(list).not.toMatch(/layout|admin|parent|sheets/);
  });

  it('never lists the page under its file name', () => {
    expect(precacheList(MANIFEST)).not.toContain('/index.html');
  });

  it('refuses a manifest without the entry or with a missing chunk', () => {
    expect(() => precacheList({})).toThrow('no index.html entry');
    expect(() =>
      precacheList({ 'index.html': { file: 'assets/a.js', isEntry: true, imports: ['_gone.js'] } }),
    ).toThrow('no chunk _gone.js');
  });
});

describe('precacheVersion', () => {
  const list = precacheList(MANIFEST);

  it('is stable for the same build', () => {
    expect(precacheVersion(list, '<html>')).toBe(precacheVersion([...list], '<html>'));
    expect(precacheVersion(list, '<html>')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('changes when a file or the page changes', () => {
    const base = precacheVersion(list, '<html>');
    expect(precacheVersion([...list, '/assets/x.js'], '<html>')).not.toBe(base);
    expect(precacheVersion(list, '<html lang="ar">')).not.toBe(base);
  });
});
