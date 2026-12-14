// Keeps docs/security/webauthn-checklist.md honest (D-091, D-099): every WebAuthn L3 step of §7.1 and
// §7.2 appears exactly once; a done step's marker sits in exactly one source file, the one cited,
// and a test whose name contains the step exists in the cited test file; a skipped step gives a
// reason; no step is deferred (the T0.5b merge gate); every marker in the source is known. A step
// split between the verifier and its caller carries a `:caller` marker at the caller, held to the
// same rules through the "Caller duties" table.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../', import.meta.url);
// The client's steps (T0.7b): cited from the repository root as `apps/web/src/...`.
const WEB = 'apps/web/src/';
const ROOT = new URL('../../../../../', import.meta.url);
const CHECKLIST = new URL('../../../../../docs/security/webauthn-checklist.md', import.meta.url);
const STEP_COUNTS = { '7.1': 29, '7.2': 25 } as const;
const STEP = /^L3-7\.[12]-s\d+$/;
const DUTY = /^L3-7\.[12]-s\d+:caller$/;

interface Row {
  readonly id: string;
  readonly what: string;
  readonly code: string;
  readonly test: string;
  readonly status: string;
}

const unquote = (cell: string): string => cell.replace(/^`|`$/g, '');

function tableRows(): Row[] {
  return readFileSync(CHECKLIST, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('| L3-'))
    .map((line) => {
      const [id = '', what = '', code = '', test = '', status = ''] = line
        .slice(1, -1)
        .split(' | ')
        .map((cell) => cell.trim());
      return { id, what, code: unquote(code), test: unquote(test), status };
    });
}

const read = (path: string): string =>
  readFileSync(new URL(path, path.startsWith(WEB) ? ROOT : SRC), 'utf8');

/** Every TypeScript file under the API's src, and the web app's under `apps/web/src/`. */
const listed = (root: URL, prefix: string): string[] =>
  readdirSync(fileURLToPath(root), { recursive: true, encoding: 'utf8' })
    .map((entry) => `${prefix}${entry.replaceAll('\\', '/')}`)
    .filter((path) => /\.tsx?$/.test(path));
const sources = [...listed(SRC, ''), ...listed(new URL(WEB, ROOT), WEB)];
const isTest = (path: string): boolean => /\.test\.tsx?$/.test(path);

/** Where each marker (`webauthn:<step>` or `webauthn:<step>:caller`) appears in non-test code. */
function markerLocations(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const path of sources.filter((path) => !isTest(path))) {
    for (const [, marker = ''] of read(path).matchAll(/webauthn:(L3-7\.[12]-s\d+(?::caller)?)/g)) {
      const paths = found.get(marker) ?? [];
      if (!paths.includes(path)) paths.push(path);
      found.set(marker, paths);
    }
  }
  return found;
}

/** The titles of the `it`, `test` and `describe` calls in a test file, including `.each` forms. */
function testTitles(source: string): string[] {
  const titles: string[] = [];
  const quoted = String.raw`(['"${'`'}])((?:\\.|(?!\1)[^\\])*)\1`;
  // A direct title: `it('…'`, `describe.skip('…'`.
  const call = new RegExp(
    String.raw`\b(?:it|test|describe)(?:\.(?:skip|only))?\(\s*` + quoted,
    'gs',
  );
  for (const match of source.matchAll(call)) titles.push(match[2] ?? '');
  // An `.each([...])` table: its title follows the table, and the first string of each row is the
  // `%s` in that title.
  for (const each of source.matchAll(/\.each(?:<[^()]*?>)?\(\s*\[/g)) {
    const start = (each.index ?? 0) + each[0].length;
    const end = source.indexOf('])(', start);
    if (end < 0) continue;
    const title = new RegExp(String.raw`^\]\)\(\s*` + quoted, 's').exec(source.slice(end));
    if (title !== null) titles.push(title[2] ?? '');
    const table = source.slice(start, end);
    const row = /\[\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
    for (const match of table.matchAll(row)) titles.push(match[2] ?? '');
  }
  return titles;
}

/** Whether a title names the step (`7.2-s1` must not match `7.2-s11`). */
const names = (title: string, step: string): boolean =>
  new RegExp(`${step.slice(3).replaceAll('.', '\\.')}(?!\\d)`).test(title);

describe('the WebAuthn L3 checklist (D-091, D-099)', () => {
  const all = tableRows();
  const steps = all.filter((row) => STEP.test(row.id));
  const duties = all.filter((row) => DUTY.test(row.id));
  const locations = markerLocations();

  it('has only step rows and caller-duty rows', () => {
    expect(all.filter((row) => !STEP.test(row.id) && !DUTY.test(row.id))).toEqual([]);
  });

  it('lists every step of §7.1 and §7.2 exactly once, in order', () => {
    const expected = Object.entries(STEP_COUNTS).flatMap(([section, count]) =>
      Array.from({ length: count }, (_, index) => `L3-${section}-s${index + 1}`),
    );
    expect(steps.map((row) => row.id)).toEqual(expected);
  });

  it('describes every step and gives it done or a skip reason: none is deferred (merge gate)', () => {
    for (const row of steps) {
      expect(row.what, row.id).not.toBe('');
      expect(row.status, row.id).toMatch(/^(done|skipped: .{10,})$/);
    }
  });

  it('leaves code and test empty for a skipped step', () => {
    for (const row of steps.filter((row) => row.status !== 'done')) {
      expect([row.code, row.test], row.id).toEqual(['', '']);
    }
  });

  it('puts each done step’s marker in exactly one source file, the one cited', () => {
    const done = steps.filter((row) => row.status === 'done');
    expect(done.length).toBeGreaterThan(40);
    for (const row of done) {
      expect(locations.get(row.id), row.id).toEqual([row.code]);
    }
  });

  it('puts each caller duty’s marker in exactly one source file, the one cited, outside the verifier', () => {
    expect(duties.map((row) => row.id).sort()).toEqual([
      'L3-7.1-s8:caller',
      'L3-7.2-s11:caller',
      'L3-7.2-s6:caller',
    ]);
    for (const row of duties) {
      const step = row.id.replace(/:caller$/, '');
      expect(steps.find((candidate) => candidate.id === step)?.status, row.id).toBe('done');
      expect(row.what, row.id).not.toBe('');
      expect(row.code.startsWith('platform/webauthn/'), row.id).toBe(false);
      expect(locations.get(row.id), row.id).toEqual([row.code]);
    }
  });

  it('names each done step and caller duty in a test title in the cited test file', () => {
    for (const row of [...steps.filter((row) => row.status === 'done'), ...duties]) {
      const step = row.id.replace(/:caller$/, '');
      expect(isTest(row.test), `${row.id}: ${row.test}`).toBe(true);
      expect(
        testTitles(read(row.test)).some((title) => names(title, step)),
        `${row.id} in a test title of ${row.test}`,
      ).toBe(true);
    }
  });

  it('has no marker in the source that the checklist does not know', () => {
    const known = new Set([
      ...steps.filter((row) => row.status === 'done').map((row) => row.id),
      ...duties.map((row) => row.id),
    ]);
    expect([...locations.keys()].filter((marker) => !known.has(marker))).toEqual([]);
  });

  it('reads test titles, not file text', () => {
    const sample = [
      "it('refuses a reused challenge (L3-7.2-s11)', async () => {});",
      'describe.each([1])(`works for 7.1-s3 %s`, () => {});',
      '// a comment naming 7.2-s6 is not a test',
      "it.each<[string, Record<string, unknown>]>([['row one 7.2-s9', {}], ['row two', {}]])('rejects %s', () => {});",
    ].join('\n');
    expect(testTitles(sample)).toEqual([
      'refuses a reused challenge (L3-7.2-s11)',
      'works for 7.1-s3 %s',
      'rejects %s',
      'row one 7.2-s9',
      'row two',
    ]);
    expect(names('covers 7.2-s11', 'L3-7.2-s1')).toBe(false);
    expect(names('covers 7.2-s1 and more', 'L3-7.2-s1')).toBe(true);
  });
});
