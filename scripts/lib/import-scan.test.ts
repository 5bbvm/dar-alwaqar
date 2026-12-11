import { describe, expect, it } from 'vitest';
import { scanImports, tokenize } from './import-scan.ts';

/** The two characters that open a template substitution, kept out of string literals. */
const SUB = ['$', '{'].join('');

const specs = (source: string): string[] => scanImports(source).imports.map((ref) => ref.specifier);

describe('scanImports', () => {
  it('finds static, type-only, side-effect and multi-line imports', () => {
    const source = [
      "import a from './a.ts';",
      "import type { B } from './b.ts';",
      "import './c.ts';",
      'import {',
      '  d,',
      '  type E,',
      "} from './d.ts';",
      "import * as f from './f.ts';",
    ].join('\n');
    expect(specs(source)).toEqual(['./a.ts', './b.ts', './c.ts', './d.ts', './f.ts']);
  });

  it('finds re-exports, including export * and type re-exports', () => {
    const source = [
      "export * from './a.ts';",
      "export * as b from './b.ts';",
      "export { c } from './c.ts';",
      "export type { D } from './d.ts';",
      'export const e = 1;',
      'export { e as f };',
    ].join('\n');
    expect(scanImports(source).imports).toEqual([
      { specifier: './a.ts', line: 1, kind: 'export' },
      { specifier: './b.ts', line: 2, kind: 'export' },
      { specifier: './c.ts', line: 3, kind: 'export' },
      { specifier: './d.ts', line: 4, kind: 'export' },
    ]);
  });

  it('finds dynamic and type-position imports with literal specifiers', () => {
    const source = "const m = await import('./m.ts');\ntype T = typeof import('./t.ts', {});";
    expect(scanImports(source).imports.map((ref) => [ref.specifier, ref.kind])).toEqual([
      ['./m.ts', 'dynamic'],
      ['./t.ts', 'dynamic'],
    ]);
  });

  it('treats a slash after a number as division, so a later dynamic import is still found', () => {
    const source = "const a = 4 / 2; const m = import('../../modules/x/repository.ts');";
    expect(specs(source)).toEqual(['../../modules/x/repository.ts']);
    expect(scanImports("const b = 1.5e3 / 3 / 2;\nimport c from './c.ts';").errors).toEqual([]);
  });

  it('ignores imports inside comments, strings, templates and regexes', () => {
    const source = [
      "// import x from './comment.ts';",
      "/* import y from './block.ts'; */",
      'const s = "import z from \'./string.ts\'";',
      "const t = `import w from './template.ts' " + SUB + "'x'} done`;",
      "const r = /import v from '.\\/regex.ts'/;",
      'const q = x.import;',
      'const meta = import.meta.env;',
      "import real from './real.ts';",
    ].join('\n');
    expect(scanImports(source)).toEqual({
      imports: [{ specifier: './real.ts', line: 8, kind: 'import' }],
      errors: [],
    });
  });

  it('keeps scanning after template substitutions with braces and nested templates', () => {
    const source = `const a = \`x ${SUB} { k: \`y ${SUB}1}\` }.k } z\`;\nimport b from './b.ts';`;
    expect(specs(source)).toEqual(['./b.ts']);
  });

  it('fails closed on non-literal dynamic imports, require and unparseable imports', () => {
    const source = "await import(name);\nconst x = require('./x.js');\nimport { a };";
    expect(scanImports(source).errors).toEqual([
      { line: 1, message: 'dynamic import() needs a literal specifier' },
      { line: 2, message: 'require() is not allowed' },
      { line: 3, message: 'unparseable import' },
    ]);
  });

  it('fails closed on an export * without a source', () => {
    expect(scanImports('export * ;').errors).toEqual([{ line: 1, message: 'unparseable export' }]);
  });

  it.each([
    ['an unterminated string', "const s = 'abc"],
    ['an unterminated comment', '/* abc'],
    ['an unterminated template', '`abc'],
    ['an unterminated regex', 'const r = /abc\n'],
    ['an unterminated substitution', `\`${SUB} a`],
    ['an unterminated template after a substitution', `\`${SUB}a} b`],
  ])('reports %s as untokenizable', (_label, source) => {
    expect(tokenize(source)).toBeUndefined();
    expect(scanImports(source).errors).toEqual([
      { line: 0, message: 'could not tokenize the file' },
    ]);
  });

  it('treats a slash after a value as division, and handles escapes and regex classes', () => {
    const source =
      "const a = b / c / d;\nconst r = /[/'\"]\\//g;\nconst e = 'it\\'s';\nimport x from './x.ts';";
    expect(specs(source)).toEqual(['./x.ts']);
  });

  it('starts a regex after keywords such as return', () => {
    const source = "function f() { return /'/.test(s); }\nimport x from './x.ts';";
    expect(specs(source)).toEqual(['./x.ts']);
  });
});

describe('scanImports: JSX (.tsx, D-100)', () => {
  const jsx = (source: string) => scanImports(source, { jsx: true });
  const specs = (source: string) => jsx(source).imports.map((ref) => ref.specifier);

  it('skips tags, attribute strings and text, quotes and slashes included', () => {
    const source = [
      "import { a } from './a.tsx';",
      'const X = () => <div className="a">{t.x}</div>;',
      `const Y = () => <p title="it's">don't "stop" a / b</p>;`,
      `const Z = () => (\n  <Root>\n    <Item a={1} b='q"' />\n  </Root>\n);`,
      'const F = () => <></>;',
      "import { b } from './b.ts';",
    ].join('\n');
    expect(jsx(source)).toEqual({
      imports: [
        { specifier: './a.tsx', line: 1, kind: 'import' },
        { specifier: './b.ts', line: 10, kind: 'import' },
      ],
      errors: [],
    });
  });

  it('reads every { … } inside JSX as code, nested elements included', () => {
    expect(
      specs(
        "const X = () => <p onClick={() => import('./lazy.tsx')}>{c ? <A /> : <B x={{ y: 1 }} />}{'}'}</p>;",
      ),
    ).toEqual(['./lazy.tsx']);
  });

  it('keeps comparisons, type arguments and regular expressions as code', () => {
    expect(
      specs("const n = a < b ? 1 : 2; const m = f<string>(x); const r = /<a>/;\nimport './b.ts';"),
    ).toEqual(['./b.ts']);
  });

  it('fails closed on an element it cannot follow', () => {
    expect(jsx('const X = () => <p>unclosed').errors).toEqual([
      { line: 0, message: 'could not tokenize the file' },
    ]);
    expect(jsx('const X = () => <A>text</B>;').errors).toHaveLength(1);
  });

  it('treats < as a comparison in .ts files', () => {
    expect(scanImports("const X = a <b;\nimport './b.ts';").imports).toHaveLength(1);
  });
});

describe('scanImports: JSX inside an attribute expression', () => {
  it('reads an element passed as a prop after another attribute', () => {
    const source =
      "const X = () => <F dir={a ? 'b' : undefined} t={<button onClick={() => s((v) => !v)}><I /></button>} />;\nimport './b.ts';";
    expect(scanImports(source, { jsx: true })).toEqual({
      imports: [{ specifier: './b.ts', line: 2, kind: 'import' }],
      errors: [],
    });
  });
});

describe('scanImports: JSX review probes (D-100)', () => {
  const jsx = (source: string) => scanImports(source, { jsx: true });

  it.each([
    "const f = <T extends unknown>(x: T) => x;\nconst L = () => import('../roles/admin/home.tsx');\n// </T>",
    "type F = <T>(x: T) => T;\nconst L = () => import('../roles/admin/home.tsx');",
    "const f: <T>(x: T) => T = (x) => x;\nconst L = () => import('../roles/admin/home.tsx');",
    "const f = <T,>(x: T) => x;\nconst L = () => import('../roles/admin/home.tsx');",
    "const f = <K extends string>(k: K) => <p>{k}</p>;\nconst L = () => import('../roles/admin/home.tsx');",
  ])('never hides the import after type parameters: %s', (source) => {
    // Either the import is found, or the file fails closed.
    const result = jsx(source);
    const found = result.imports.some((ref) => ref.specifier === '../roles/admin/home.tsx');
    expect(found || result.errors.length > 0).toBe(true);
  });

  it('never hides an import in JSX text that starts with a parenthesis', () => {
    const result = jsx(
      "export const C = () => <b>(it's) {import('../roles/admin/x.tsx')} it's</b>;",
    );
    const found = result.imports.some((ref) => ref.specifier === '../roles/admin/x.tsx');
    expect(found || result.errors.length > 0).toBe(true);
  });

  it('fails closed when skipped JSX text mentions a module keyword', () => {
    expect(jsx("const X = () => <p>import x from 'y'</p>;").errors).toHaveLength(1);
    expect(jsx('const X = () => <p title="export">a</p>;').errors).toHaveLength(1);
    expect(jsx('const X = () => <p data-require>a</p>;').errors).toHaveLength(1);
  });

  it('skips comments inside a tag and checks the closing name', () => {
    expect(jsx('const X = () => <div /* c */ className="a">b</div>;').errors).toEqual([]);
    expect(jsx('const X = () => <div>b</span>;').errors).toHaveLength(1);
  });

  it('refuses import.meta.glob and checks new URL(…, import.meta.url) as an import', () => {
    expect(scanImports("const m = import.meta.glob('../roles/admin/*.tsx');").errors).toEqual([
      { line: 1, message: 'import.meta.glob is not allowed' },
    ]);
    expect(
      scanImports("new Worker(new URL('../roles/admin/w.ts', import.meta.url));").imports,
    ).toEqual([{ specifier: '../roles/admin/w.ts', line: 1, kind: 'url' }]);
    expect(scanImports('const u = import.meta.url;').imports).toEqual([
      { specifier: '', line: 1, kind: 'url' },
    ]);
    expect(scanImports('const m = import.meta.env;').imports).toEqual([]);
  });
});
