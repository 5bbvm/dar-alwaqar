import { describe, expect, it } from 'vitest';
import { moduleMap } from './module-map.ts';

describe('moduleMap (T0.7 plan S15)', () => {
  it('keeps the app source modules of each chunk, relative and sorted', () => {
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
      'assets/admin-A.js': ['src/roles/admin/layout.tsx', 'src/roles/admin/rail.tsx'],
      'assets/vendor-B.js': [],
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
