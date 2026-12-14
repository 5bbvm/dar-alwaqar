import { describe, expect, it } from 'vitest';
import { moduleMap } from './module-map.ts';

describe('moduleMap (T0.7 plan S15)', () => {
  it('keeps the app source modules of each chunk, relative and sorted, then its packages', () => {
    const map = moduleMap(
      [
        {
          fileName: 'assets/admin-A.js',
          moduleIds: [
            'C:\\app\\web\\src\\roles\\admin\\layout.tsx',
            'C:/app/web/src/roles/admin/rail.tsx?used',
            'C:/app/web/node_modules/react/index.js',
            '\0vite/preload-helper.js',
          ],
        },
        { fileName: 'assets/vendor-B.js', moduleIds: ['C:/app/web/node_modules/react/index.js'] },
      ],
      'C:\\app\\web\\',
    );
    expect(map).toEqual({
      'assets/admin-A.js': ['src/roles/admin/layout.tsx', 'src/roles/admin/rail.tsx', 'npm:react'],
      'assets/vendor-B.js': ['npm:react'],
    });
  });

  it('does not take a sibling folder for the app', () => {
    const map = moduleMap(
      [{ fileName: 'a.js', moduleIds: ['/x/web-old/src/a.ts', '/x/web/src/b.ts'] }],
      '/x/web',
    );
    expect(map['a.js']).toEqual(['src/b.ts']);
  });
});

describe('moduleMap packages (T0.7b)', () => {
  it('names each bundled package once, scoped or not, through pnpm’s nested folders', () => {
    const map = moduleMap(
      [
        {
          fileName: 'a.js',
          moduleIds: [
            '/x/web/node_modules/.pnpm/lean-qr@2.7.4/node_modules/lean-qr/index.mjs',
            '/x/web/node_modules/.pnpm/lean-qr@2.7.4/node_modules/lean-qr/extras.mjs',
            '/x/web/node_modules/@base-ui-components/react/dialog/index.js',
            '\0commonjsHelpers.js',
          ],
        },
      ],
      '/x/web',
    );
    expect(map['a.js']).toEqual(['npm:@base-ui-components/react', 'npm:lean-qr']);
  });
});
