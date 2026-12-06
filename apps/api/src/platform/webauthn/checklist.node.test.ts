// Keeps docs/security/webauthn-checklist.md honest (D-091): every WebAuthn L3 step of §7.1 and §7.2
// appears exactly once; a done step's file carries its marker and its test file names the step; a
// skipped or deferred step gives a reason. The T0.5b merge gate (P6) also refuses deferred rows.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../', import.meta.url);
const CHECKLIST = new URL('../../../../../docs/security/webauthn-checklist.md', import.meta.url);
const STEP_COUNTS = { '7.1': 29, '7.2': 25 } as const;

interface Row {
  readonly step: string;
  readonly what: string;
  readonly code: string;
  readonly test: string;
  readonly status: string;
}

const unquote = (cell: string): string => cell.replace(/^`|`$/g, '');

function rows(): Row[] {
  return readFileSync(CHECKLIST, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('| L3-'))
    .map((line) => {
      const [step = '', what = '', code = '', test = '', status = ''] = line
        .slice(1, -1)
        .split(' | ')
        .map((cell) => cell.trim());
      return { step, what, code: unquote(code), test: unquote(test), status };
    });
}

const read = (path: string): string => readFileSync(new URL(path, SRC), 'utf8');

describe('the WebAuthn L3 checklist (D-091)', () => {
  const all = rows();

  it('lists every step of §7.1 and §7.2 exactly once, in order', () => {
    const expected = Object.entries(STEP_COUNTS).flatMap(([section, count]) =>
      Array.from({ length: count }, (_, index) => `L3-${section}-s${index + 1}`),
    );
    expect(all.map((row) => row.step)).toEqual(expected);
  });

  it('describes every step and gives every row a known status', () => {
    for (const row of all) {
      expect(row.what, row.step).not.toBe('');
      expect(row.status, row.step).toMatch(/^(done|skipped: .{10,}|deferred: T0\.5b P\d.{10,})$/);
    }
  });

  it('cites, for each done step, a file with its marker and a test file naming it', () => {
    const done = all.filter((row) => row.status === 'done');
    expect(done.length).toBeGreaterThan(0);
    for (const row of done) {
      expect(read(row.code), `${row.step} marker in ${row.code}`).toContain(`webauthn:${row.step}`);
      expect(read(row.test), `${row.step} in ${row.test}`).toContain(row.step.slice(3));
    }
  });

  it('leaves code and test empty for a step that is not done', () => {
    for (const row of all.filter((row) => row.status !== 'done')) {
      expect([row.code, row.test], row.step).toEqual(['', '']);
    }
  });

  it('has no marker in the code that the checklist does not mark done', () => {
    const doneSteps = new Set(all.filter((row) => row.status === 'done').map((row) => row.step));
    const files = [
      'platform/webauthn/verify.ts',
      'platform/webauthn/authenticator-data.ts',
      'platform/webauthn/client-data.ts',
      'platform/webauthn/cbor.ts',
      'platform/webauthn/cose.ts',
      'platform/webauthn/der.ts',
      'modules/mfa/model.ts',
      'modules/mfa/repository.ts',
      'modules/mfa/service/enroll.ts',
      'modules/mfa/service/verify.ts',
    ];
    for (const file of files) {
      for (const [, step = ''] of read(file).matchAll(/webauthn:(L3-7\.[12]-s\d+)/g)) {
        expect(doneSteps.has(step), `${step} in ${file}`).toBe(true);
      }
    }
  });
});
