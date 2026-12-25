import { describe, expect, it } from 'vitest';
import {
  accessVerdict,
  answerSummary,
  bareDeployRefused,
  blocklistCount,
  bookmarkOf,
  CLOSED_PROOF_MS,
  closedProven,
  d1Rows,
  invalidVersionRefused,
  migrationState,
  RemoteError,
  restoredBookmarks,
  topLevelAbsent,
} from './remote.ts';

// Recorded from wrangler 4.169.0 `d1 execute --json` on a local database (names only).
const MIGRATIONS = JSON.stringify([
  {
    results: [{ name: '0001_people.sql' }, { name: '0002_accounts.sql' }],
    success: true,
    meta: { duration: 0 },
  },
]);
const COUNT = (n: unknown): string =>
  JSON.stringify([{ results: [{ n }], success: true, meta: { duration: 0 } }]);

describe('d1Rows', () => {
  it.each([
    ['not JSON', 'x', 'not JSON'],
    [
      'two results',
      '[{"results":[],"success":true},{"results":[],"success":true}]',
      'not one statement',
    ],
    ['a failure', '[{"results":[],"success":false}]', 'did not succeed'],
    ['no rows', '[{"success":true}]', 'has no rows'],
    ['scalar rows', '[{"results":[1],"success":true}]', 'not objects'],
    ['null', '[null]', 'did not succeed'],
  ])('refuses %s', (_label, output, message) => {
    expect(() => d1Rows(output)).toThrow(RemoteError);
    expect(() => d1Rows(output)).toThrow(message);
  });
});

describe('migrationState', () => {
  it('finds nothing pending when the checkout matches', () => {
    expect(migrationState(MIGRATIONS, ['0001_people.sql', '0002_accounts.sql'])).toEqual({
      pending: [],
      unknown: [],
    });
  });

  it('finds a pending migration', () => {
    expect(
      migrationState(MIGRATIONS, ['0001_people.sql', '0002_accounts.sql', '0003_x.sql']).pending,
    ).toEqual(['0003_x.sql']);
  });

  it('finds an applied migration the code does not know', () => {
    expect(migrationState(MIGRATIONS, ['0001_people.sql']).unknown).toEqual(['0002_accounts.sql']);
  });

  it('refuses a row without a name', () => {
    expect(() => migrationState(COUNT(1), [])).toThrow('has no name');
  });
});

describe('blocklistCount', () => {
  it('reads the count', () => {
    expect(blocklistCount(COUNT(0))).toBe(0);
    expect(blocklistCount(COUNT(12))).toBe(12);
  });

  it.each([
    ['a string', '3'],
    ['a fraction', 1.5],
    ['a negative', -1],
    ['nothing', null],
  ])('refuses %s', (_label, n) => {
    expect(() => blocklistCount(COUNT(n))).toThrow('not a whole number');
  });
});

describe('answerSummary', () => {
  it('names the exit code and each error code once, and nothing else of the output', () => {
    const output = 'private text [code: 10090]\nagain [code: 10090] [code: 10007]';
    expect(answerSummary(output, 1)).toBe('exit code 1, error code 10090, 10007');
    expect(answerSummary('private text', 0)).toBe('exit code 0, no error code');
  });

  it('tells an empty list from a real deployment, by length only', () => {
    expect(answerSummary('[]', 0)).toBe('exit code 0, no error code, a list of 0');
    expect(answerSummary('[{"author":"private"}]', 0)).toBe(
      'exit code 0, no error code, a list of 1',
    );
  });
});

describe('topLevelAbsent', () => {
  // The shape of wrangler's "not found" error; the real output is recorded on the first run (T0.8a).
  const NOT_FOUND =
    'X [ERROR] A request to the Cloudflare API (/accounts/***/workers/scripts/dar-alwaqar-api/deployments) failed.\n  This Worker does not exist on your account. [code: 10007]';

  it('passes only on a failing "not found"', () => {
    expect(topLevelAbsent(NOT_FOUND, 1)).toBe(true);
  });

  it.each([
    ['a listed deployment', '[{"id":"x"}]', 0],
    ['an authentication error', 'Authentication error [code: 10000]', 1],
    ['a network error', 'fetch failed', 1],
    ['"not found" with success', NOT_FOUND, 0],
    ['"not found" with an unreadable exit code', NOT_FOUND, Number.NaN],
  ])('fails on %s', (_label, output, code) => {
    expect(topLevelAbsent(output, code)).toBe(false);
  });
});

describe('accessVerdict', () => {
  it('passes a redirect to the Access login', () => {
    expect(accessVerdict(302, 'https://team.cloudflareaccess.com/cdn-cgi/access/login/x')).toBe(
      'access',
    );
  });

  it.each([
    ['a 200', 200, null],
    ['a 301 to Access', 301, 'https://team.cloudflareaccess.com/'],
    ['a 302 elsewhere', 302, 'https://example.com/'],
    ['a 302 to a lookalike', 302, 'https://cloudflareaccess.com.example.com/'],
    ['a 302 over http', 302, 'http://team.cloudflareaccess.com/'],
    ['a 302 without a location', 302, null],
    ['a 302 to garbage', 302, 'not a url'],
    ['a 403 without the marker', 403, null],
    ['a 500', 500, null],
  ])('fails %s', (_label, status, location) => {
    expect(accessVerdict(status, location)).toBe('not-access');
  });

  it('passes a 403 only with the recorded marker', () => {
    const marker = (body: string): boolean => body.includes('Cloudflare Access');
    expect(accessVerdict(403, null, marker, 'Forbidden by Cloudflare Access')).toBe('access');
    expect(accessVerdict(403, null, marker, 'Forbidden')).toBe('not-access');
  });
});

describe('the proofs', () => {
  it('accepts only the client-side missing-secrets refusal for a bare deploy', () => {
    const refusal =
      'X [ERROR] The following required secrets have not been set: AUTH_THROTTLE_KEY, MFA_TOTP_KEYS, MFA_RECOVERY_KEYS\nThis Worker does not exist yet, so secrets cannot be set in advance with `wrangler secret put`.';
    expect(bareDeployRefused(refusal, 1)).toBe(true);
    expect(bareDeployRefused(refusal, 0)).toBe(false);
    expect(bareDeployRefused('Authentication error [code: 10000]', 1)).toBe(false);
    expect(bareDeployRefused('Uploaded dar-alwaqar-api', 0)).toBe(false);
    expect(bareDeployRefused('The following required secrets have not been set: X', 1)).toBe(false);
  });

  it("accepts only the Worker's own refusal of the invalid origin", () => {
    const refusal =
      'X [ERROR] Uncaught ConfigError: Invalid configuration: APP_ORIGIN (custom) at worker.js [code: 10021]';
    expect(invalidVersionRefused(refusal, 1)).toBe(true);
    expect(invalidVersionRefused(refusal, 0)).toBe(false);
    expect(
      invalidVersionRefused('Script startup failed: Uncaught Error: boom [code: 10021]', 1),
    ).toBe(false);
    expect(invalidVersionRefused('Invalid configuration: MFA_TOTP_KEYS (custom)', 1)).toBe(false);
    expect(invalidVersionRefused(`${refusal} Authentication error [code: 10000]`, 1)).toBe(false);
    expect(invalidVersionRefused('fetch failed', 1)).toBe(false);
  });
});

describe('bookmarkOf', () => {
  it('reads the bookmark', () => {
    const bookmark = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';
    expect(bookmarkOf(JSON.stringify({ bookmark, timestamp: 'x' }))).toBe(bookmark);
  });

  it.each([
    ['not JSON', 'x', 'not JSON'],
    ['no bookmark', '{}', 'holds no bookmark'],
    ['an odd bookmark', '{"bookmark":"$(x)"}', 'holds no bookmark'],
    ['null', 'null', 'holds no bookmark'],
  ])('refuses %s', (_label, output, message) => {
    expect(() => bookmarkOf(output)).toThrow(message);
  });
});

describe('closedProven', () => {
  const NOW = 1_800_000_000_000;
  const rows = (results: unknown[]) => JSON.stringify([{ success: true, results }]);

  it('accepts a preview or reconciliation that finished within 6 hours', () => {
    expect(closedProven(rows([{ finished_at: NOW - 60_000 }]), NOW)).toBe(true);
    expect(closedProven(rows([{ finished_at: NOW - CLOSED_PROOF_MS + 1 }]), NOW)).toBe(true);
  });

  it.each([
    ['none at all', []],
    ['one exactly 6 hours old', [{ finished_at: NOW - CLOSED_PROOF_MS }]],
    ['one in the future', [{ finished_at: NOW + 1 }]],
    ['a time as text', [{ finished_at: String(NOW) }]],
    ['no time', [{ finished_at: null }]],
    ['two rows', [{ finished_at: NOW }, { finished_at: NOW }]],
  ])('refuses %s', (_label, results) => {
    expect(closedProven(rows(results), NOW)).toBe(false);
  });

  it('throws on output that is not a successful statement', () => {
    expect(() => closedProven('[{"success":false}]', NOW)).toThrow('did not succeed');
  });
});

describe('restoredBookmarks', () => {
  const bookmark = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';
  const previous = '00000090-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';

  it('reads the restore point and the undo point', () => {
    expect(restoredBookmarks(JSON.stringify({ bookmark, previous_bookmark: previous }))).toEqual({
      bookmark,
      previous,
    });
  });

  it.each([
    ['not JSON', 'x', 'not JSON'],
    ['no undo point', JSON.stringify({ bookmark }), 'holds no bookmarks'],
    [
      'an odd undo point',
      JSON.stringify({ bookmark, previous_bookmark: '$(x)' }),
      'holds no bookmarks',
    ],
    ['null', 'null', 'holds no bookmarks'],
  ])('refuses %s', (_label, output, message) => {
    expect(() => restoredBookmarks(output)).toThrow(message);
  });
});
