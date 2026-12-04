// B4, "no state change on GET" (batch plan section 9, maintainer item 11). It is enforced here, not at runtime: every
// GET and HEAD route is called signed out, signed in with the sliding-expiry touch not due, and
// signed in with it due, while the database records every statement that is not a read. The only
// write allowed is the session touch: one `UPDATE sessions` at most, and only on a route that reads
// the session.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { requireD1 } from './platform/db/binding.ts';
import { createDatabase } from './platform/db/database.ts';
import { NO_DB_DEPS } from './testing/deps.ts';
import { recordingDatabase, seedAccount, seedSession, send } from './testing/harness.ts';

const realDb = createDatabase(requireD1(env, 'DB'));
const recorder = recordingDatabase(realDb);
const app = createApp({ ...NO_DB_DEPS, db: recorder.db }, { logSink: () => {} });

/** Every GET route the app serves, with path parameters filled in. */
const getPaths = app.routes
  .filter((route) => route.method === 'GET')
  .map((route) => route.path.replaceAll(/:\w+/g, 'x'));

const MINUTE = 60_000;
const TOUCH = /^UPDATE sessions SET last_seen_at/;

describe('GET and HEAD never write (B4)', () => {
  it('serves GET routes, so the checks below are not vacuous', () => {
    expect(getPaths).toContain('/api/health');
    expect(getPaths).toContain('/api/auth/me');
  });

  it.each(['GET', 'HEAD'])(
    '%s: signed out, and with a session whose touch is not due',
    async (method) => {
      const account = await seedAccount(realDb, { passwordHash: 'unused' });
      const token = await seedSession(realDb, { personId: account.personId, role: 'student' });
      for (const path of getPaths) {
        for (const sent of [null, token]) {
          recorder.writes.length = 0;
          await send(app, path, { method, token: sent });
          expect(recorder.writes, `${method} ${path}`).toEqual([]);
        }
      }
    },
  );

  it.each(['GET', 'HEAD'])(
    '%s: signed in with the touch due, the only write is the touch',
    async (method) => {
      const account = await seedAccount(realDb, { passwordHash: 'unused' });
      for (const path of getPaths) {
        const token = await seedSession(realDb, {
          personId: account.personId,
          role: 'student',
          lastSeenAt: Date.now() - 10 * MINUTE,
        });
        recorder.writes.length = 0;
        await send(app, path, { method, token });
        expect(recorder.writes.length, `${method} ${path}`).toBeLessThanOrEqual(1);
        expect(
          recorder.writes.every((text) => TOUCH.test(text)),
          `${method} ${path}`,
        ).toBe(true);
      }
    },
  );

  it('does write the touch on a route that reads the session, so the allowance is exercised', async () => {
    const account = await seedAccount(realDb, { passwordHash: 'unused' });
    const token = await seedSession(realDb, {
      personId: account.personId,
      role: 'student',
      lastSeenAt: Date.now() - 10 * MINUTE,
    });
    recorder.writes.length = 0;
    expect((await send(app, '/api/auth/me', { token })).status).toBe(200);
    expect(recorder.writes).toHaveLength(1);
    expect(recorder.writes[0]).toMatch(TOUCH);
  });

  it('never reads the database on a public route, even with a session cookie', async () => {
    recorder.reads.length = 0;
    await send(app, '/api/health', { token: 'A'.repeat(43) });
    expect(recorder.reads).toEqual([]);
  });
});
