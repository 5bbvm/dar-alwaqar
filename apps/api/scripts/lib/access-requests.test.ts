// The commands around a restore (T2.0b, D-131): what is copied, what is stored for the Worker, and every
// refusal. The databases are the migrated schema in node:sqlite; the Worker is played by the test.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_STATES,
  AccessRequestSchema,
  CHANGES_PER_RUN,
} from '../../src/modules/restore/model.ts';
import type { SqlStatement } from '../../src/platform/db/sql.ts';
import type { SavedAccess } from './access-list.ts';
import {
  listStatements,
  MAX_ITEMS,
  readAccessEntries,
  reapplyCommand,
  saveCommand,
} from './access-requests.ts';
import type { CommandDeps } from './erasure-requests.ts';
import type { MaintenanceDb, Row } from './maintenance-db.ts';
import { isBlocklistData } from './migrations.ts';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'migrations');
const SCHEMA = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql') && !isBlocklistData(name))
  .sort()
  .map((name) => readFileSync(join(MIGRATIONS, name), 'utf8'));

const MINUTE = 60_000;
const hex = (value: number): string => value.toString(16).padStart(32, '0');
const [CHILD, PARENT, MEMBER] = [hex(1), hex(2), hex(3)] as const;

/** `worker` answers what each stored row becomes while the command waits. */
function setup(answers: string[] = [], worker: (row: Row) => string = () => 'done') {
  const sqlite = new DatabaseSync(':memory:');
  for (const text of SCHEMA) sqlite.exec(text);
  const all = (statement: SqlStatement): Row[] =>
    sqlite.prepare(statement.text).all(...(statement.params as SQLInputValue[])) as Row[];
  let failing = false;
  const db: MaintenanceDb = {
    bulk: { textBytes: 1_000, statements: 1 },
    confirmDelaysMs: [0],
    query: async (statement) => all(statement),
    apply: async (statements) => {
      if (failing) throw new Error('S3CRET response');
      for (const statement of statements) all(statement);
    },
  };
  const output: string[] = [];
  let clock = Date.now();
  const stored = (): Row[] =>
    sqlite.prepare('SELECT * FROM access_requests ORDER BY rowid').all() as Row[];
  const deps: CommandDeps = {
    operator: { db, environment: 'staging' },
    say: (text) => output.push(text),
    ask: async () => answers.shift() ?? '',
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      for (const row of stored().filter(({ state }) => state === 'pending')) {
        sqlite
          .prepare('UPDATE access_requests SET state = ? WHERE id = ?')
          .run(worker(row), row['id'] as string);
      }
    },
  };
  const log = (action: string, subject: string, details: object = {}): void => {
    sqlite
      .prepare(
        `INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
         VALUES (9, NULL, ?, 'person', ?, ?, ?)`,
      )
      .run(action, subject, hex(99), JSON.stringify(details));
  };
  const closed = (ago = 0): void => {
    sqlite
      .prepare(
        `INSERT INTO erasure_requests (id, kind, created_at, expires_at, state, finished_at)
         VALUES (?, 'preview', 1, 2, 'done', ?)`,
      )
      .run(hex(1000 + ago), Date.now() - ago);
  };
  return {
    db,
    deps,
    log,
    closed,
    stored,
    said: () => output.join(''),
    fail: () => {
      failing = true;
    },
  };
}

const save = async (from: ReturnType<typeof setup>): Promise<SavedAccess> => {
  const written: SavedAccess[] = [];
  expect(await saveCommand(from.deps, (saved) => written.push(saved))).toBe('ok');
  const [saved] = written;
  if (saved === undefined) throw new Error('Nothing was saved.');
  return saved;
};

/** The old database with changes after the restore point, and the restored one without them. */
async function restored(answers: string[], worker?: (row: Row) => string) {
  const before = setup();
  const after = setup(answers, worker);
  for (const side of [before, after]) {
    side.log('account.disabled', MEMBER);
    side.closed();
  }
  before.log('guardian.unlinked', CHILD, { guardianId: PARENT });
  before.log('account.password_reset', PARENT);
  // Written since the restore, under an ID the old log used too.
  after.log('account.disabled', hex(50));
  return { saved: await save(before), after };
}

describe('access:save', () => {
  it('writes nothing when an entry could not be read later', async () => {
    const from = setup();
    from.closed();
    from.log('account.role_revoked', MEMBER, { role: 'unheard-of' });
    const written: SavedAccess[] = [];
    await expect(saveCommand(from.deps, (saved) => written.push(saved))).rejects.toThrow(
      'An entry names an unknown role.',
    );
    expect(written).toEqual([]);
  });

  it('copies the entries about access, over several pages, and nothing else', async () => {
    const from = setup();
    from.closed();
    for (let index = 0; index < 2_001; index += 1) from.log('account.disabled', hex(index));
    from.log('person.updated', MEMBER, { fields: ['fullName'] });
    from.log('admin.removed', MEMBER);
    const { entries, environment } = await save(from);
    expect(environment).toBe('staging');
    expect(entries).toHaveLength(2_002);
    expect(entries.at(-1)).toMatchObject({ id: 2_003, action: 'admin.removed' });
    expect(from.said()).toContain('2002 entries about access saved');
    expect(from.said()).toMatch(
      /Operations log: \S+ access-save staging confirmed run [0-9a-f]{32}/,
    );
  });

  it.each([
    ['no comparison ran', undefined],
    ['the last one is six hours old', 6 * 60 * 60_000 + 5_000],
  ])('asks for a phrase when %s', async (_name, ago) => {
    const written: SavedAccess[] = [];
    for (const [answer, result] of [
      ['yes', 'stopped'],
      ['THE SERVICE IS CLOSED', 'ok'],
    ] as const) {
      const from = setup([answer]);
      if (ago !== undefined) from.closed(ago);
      expect(await saveCommand(from.deps, (saved) => written.push(saved))).toBe(result);
    }
    expect(written).toHaveLength(1);
  });
});

describe('access:reapply', () => {
  it('stores exactly what the restore undid, in a form the Worker accepts', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2']);
    expect(await reapplyCommand(after.deps, saved)).toBe('ok');
    const rows = after.stored();
    expect(rows).toMatchObject([
      { action: 'unlink_guardian', person_id: PARENT, other_id: CHILD, role: null },
      { action: 'refuse_password', person_id: PARENT, other_id: null, role: null },
    ]);
    for (const { id, action, person_id: personId, other_id: otherId } of rows) {
      const value = { id, action, personId, ...(otherId === null ? {} : { otherId }) };
      expect(AccessRequestSchema.safeParse(value).success).toBe(true);
    }
    expect(Number(rows[0]?.['requested_at'])).toBeGreaterThan(Date.now() - MINUTE);
    expect(after.said()).toContain('The restore undid 2 of them');
    expect(after.said()).toContain('Taken away: 2');
    expect(after.said()).toContain('access-reapply staging done run');
  });

  it('replaces an earlier list, one that a restore brought back included', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2', 'TAKE AWAY 2'], () => 'unchanged');
    await reapplyCommand(after.deps, saved);
    const first = after.stored().map(({ id }) => id);
    expect(await reapplyCommand(after.deps, saved)).toBe('ok');
    expect(after.stored()).toHaveLength(2);
    expect(after.stored().some(({ id }) => first.includes(id))).toBe(false);
  });

  it('names whoever kept their access, and then does not end well', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2'], ({ action }) =>
      action === 'refuse_password' ? 'last_admin' : 'done',
    );
    expect(await reapplyCommand(after.deps, saved)).toBe('stopped');
    expect(after.said()).toContain(`refuse_password, person ${PARENT}`);
    expect(after.said()).toContain('no other active admin would remain');
    expect(after.said()).toContain('The service must stay closed');
  });

  it('explains every state that is not a success', async () => {
    const settled = ['pending', 'done', 'unchanged', 'admin_password'];
    for (const state of ACCESS_STATES.filter((name) => !settled.includes(name))) {
      const { saved, after } = await restored(['TAKE AWAY 2'], () => state);
      expect(await reapplyCommand(after.deps, saved)).toBe('stopped');
      expect(after.said()).toMatch(/(Kept|Refused)[^\n]*: unlink_guardian, person/);
    }
  });

  it('names an active admin whose password was replaced, and ends well', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2'], ({ action }) =>
      action === 'refuse_password' ? 'admin_password' : 'done',
    );
    expect(await reapplyCommand(after.deps, saved)).toBe('ok');
    expect(after.said()).toMatch(new RegExp(`they must change it first[^\\n]*person ${PARENT}`));
    expect(after.said()).toContain('access-reapply staging done run');
  });

  it('does not end well with a copy made after the restore, or before any', async () => {
    const answers: string[] = [];
    const { after } = await restored(answers);
    const late = await save(after);
    expect(await reapplyCommand(after.deps, late)).toBe('stopped');
    expect(after.said()).toContain('about a copy made too late');
    expect(after.said()).not.toContain('No access to take away again');
    // Also once the closed service has logged more.
    after.log('person.updated', MEMBER);
    expect(await reapplyCommand(after.deps, late)).toBe('stopped');
    // Nothing was logged since the restore point: only a person can tell.
    answers.push('RESTORED AFTER THE COPY');
    expect(await reapplyCommand(after.deps, late)).toBe('ok');
    expect(after.said()).toContain('No access to take away again');
  });

  it('is not misled by a new entry with the number and the time of the lost one', async () => {
    const { after } = await restored([]);
    const { newest, ...late } = await save(after);
    if (newest === null) throw new Error('The log has entries.');
    const lost = { ...late, newest: { ...newest, requestId: hex(98) } };
    expect(await reapplyCommand(after.deps, lost)).toBe('ok');
  });

  it('asks the same of a copy of an empty log', async () => {
    const empty = setup();
    empty.closed();
    const saved = await save(empty);
    expect(saved.newest).toBeNull();
    expect(await reapplyCommand(empty.deps, saved)).toBe('stopped');
  });

  it('says that nothing is left when the restore undid no access', async () => {
    const { saved, after } = await restored([]);
    const same = { ...saved, entries: saved.entries.slice(0, 1) };
    expect(await reapplyCommand(after.deps, same)).toBe('ok');
    expect(after.said()).toContain('No access to take away again');
    expect(after.stored()).toEqual([]);
  });

  it('stores nothing without the typed number, from another environment, or while perhaps open', async () => {
    const wrong = await restored(['TAKE AWAY 3']);
    expect(await reapplyCommand(wrong.after.deps, wrong.saved)).toBe('stopped');
    const elsewhere = await restored(['TAKE AWAY 2']);
    const production = { ...elsewhere.saved, environment: 'production' };
    expect(await reapplyCommand(elsewhere.after.deps, production)).toBe('stopped');
    expect(elsewhere.after.said()).toContain('from production, not from staging');
    const open = setup(['TAKE AWAY 2']);
    expect(await reapplyCommand(open.deps, wrong.saved)).toBe('stopped');
    expect(open.said()).toContain('Run erasures:reconcile first');
    for (const { stored } of [wrong.after, elsewhere.after, open]) expect(stored()).toEqual([]);
  });

  it('refuses a list too long for one statement and one hour', async () => {
    const { saved, after } = await restored([`TAKE AWAY ${MAX_ITEMS + 1}`]);
    const entries = Array.from({ length: MAX_ITEMS + 1 }, (_, index) => ({
      id: 100 + index,
      at: 1,
      action: 'account.disabled',
      subject: hex(index),
      details: '{}',
    }));
    expect(await reapplyCommand(after.deps, { ...saved, entries })).toBe('stopped');
    expect(after.stored()).toEqual([]);
    // Twelve runs an hour, and wrangler's limit for one local statement.
    expect(MAX_ITEMS).toBeLessThanOrEqual(6 * CHANGES_PER_RUN);
    const items = entries.slice(0, MAX_ITEMS).map(({ subject }) => ({
      id: subject,
      action: 'unlink_guardian' as const,
      personId: subject,
      otherId: subject,
      role: null,
    }));
    const [, insert] = listStatements(items, 0);
    expect(JSON.stringify(insert?.params).length).toBeLessThan(90_000);
  });

  it('is uncertain when the list cannot be confirmed, and shows no response', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2']);
    after.fail();
    expect(await reapplyCommand(after.deps, saved)).toBe('stopped');
    expect(after.said()).toContain('access-reapply staging uncertain');
    expect(after.said()).not.toContain('S3CRET');
  });

  it('stops waiting after a while and says how to go on', async () => {
    const { saved, after } = await restored(['TAKE AWAY 2'], () => 'pending');
    expect(await reapplyCommand(after.deps, saved)).toBe('stopped');
    expect(after.said()).toContain('repeating it is safe');
  });

  it('does nothing when the statements arrive late', async () => {
    const { db, stored } = setup();
    const item = { id: hex(7), action: 'disable_account' as const, personId: MEMBER };
    const late = listStatements([{ ...item, otherId: null, role: null }], Date.now() - 11 * MINUTE);
    await db.apply(late);
    expect(stored()).toEqual([]);
    expect(await readAccessEntries(db)).toEqual([]);
  });
});
