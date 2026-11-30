import { describe, expect, it } from 'vitest';
import { findNocheck, isSourceFile } from './ts-directives.ts';

const directive = `// @ts-${'nocheck'}`;

describe('isSourceFile', () => {
  it('matches TypeScript and JavaScript sources only', () => {
    for (const path of ['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.js', 'a.mjs', 'a.jsx']) {
      expect(isSourceFile(path)).toBe(true);
    }
    for (const path of ['a.md', 'a.json', 'a.ts.snap']) {
      expect(isSourceFile(path)).toBe(false);
    }
  });
});

describe('findNocheck', () => {
  it('reports each line that disables type-checking', () => {
    expect(findNocheck('src/a.ts', `const a = 1;\r\n${directive}\n`)).toEqual(['src/a.ts:2']);
  });

  it('reports nothing for clean files', () => {
    expect(findNocheck('src/a.ts', 'const a = 1;\n')).toEqual([]);
  });
});
