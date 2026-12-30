// The erasure commands (D-107): what they ask, what they store, and that they never change a person
// themselves. The database is the migrated schema in node:sqlite; the Worker is played by the test.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ErasureRequestRowSchema, OUTCOMES } from '../../src/modules/erasure/model.ts';
import type { SqlStatement } from '../../src/platform/db/sql.ts';
import {
  type CommandDeps,
  erasePersonCommand,
  findPerson,
  outcomeText,
  reconcileCommand,
  requestStatement,
  statusCommand,
} from './erasure-requests.ts';
import type { MaintenanceDb, Row } from './maintenance-db.ts';
import { isBlocklistData } from './migrations.ts';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'migrations');
const SCHEMA = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql') && !isBlocklistData(name))
  .sort()
  .map((name) => readFileSync(join(MIGRATIONS, name), 'utf8'));

let counter = 0;
const hexId = (): string => (++counter).toString(16).padStart(32, '0');

type Change = Record<string, SQLInputValue>;

function setup(answers: string[], worker: (row: Row) => Change = () => ({})) {
  const sqlite = new DatabaseSync(':memory:');
  for (const text of SCHEMA) sqlite.exec(text);
  const all = (statement: SqlStatement): Row[] =>
    sqlite.prepare(statement.text).all(...(statement.params as SQLInputValue[])) as Row[];
  let failApply = false;
  const db: MaintenanceDb = {
    bulk: { textBytes: 1_000, statements: 1 },
    confirmDelaysMs: [0],
    query: async (statement) => all(statement),
    apply: async (statements) => {
      if (failApply) throw new Error('S3CRET response');
      for (const statement of statements) all(statement);
    },
  };
  const output: string[] = [];
  const questions: string[] = [];
  const requests = (): Row[] =>
    sqlite.prepare('SELECT * FROM erasure_requests ORDER BY rowid').all() as Row[];
  let clock = Date.now();
  const deps: CommandDeps = {
    operator: { db, environment: 'staging' },
    say: (text) => output.push(text),
    ask: async (question) => {
      questions.push(question);
      return answers.shift() ?? '';
    },
    now: () => clock,
    // The Worker runs while the command waits.
    sleep: async (ms) => {
      clock += ms;
      for (const row of requests().filter(({ state }) => state === 'pending')) {
        for (const [name, value] of Object.entries(worker(row))) {
          sqlite
            .prepare(`UPDATE erasure_requests SET ${name} = ? WHERE id = ?`)
            .run(value, row['id'] as string);
        }
      }
    },
  };
  function person(loginCode: string, role: string | null, name = 'Synthetic Learner'): string {
    const id = hexId();
    sqlite
      .prepare(
        `INSERT INTO people (id, full_name, gender, status, created_at, updated_at, erased_at) VALUES (?, ?, 'female', 'active', 1, 1, NULL)`,
      )
      .run(id, name);
    if (role !== null) {
      sqlite
        .prepare(
          `INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
           VALUES (?, ?, 'x', 0, 'active', 1, 1)`,
        )
        .run(id, loginCode);
      sqlite.prepare('INSERT INTO account_roles (person_id, role) VALUES (?, ?)').run(id, role);
    }
    return id;
  }
  return {
    deps,
    output,
    questions,
    requests,
    person,
    sqlite,
    text: () => output.join(''),
    breakApply: () => {
      failApply = true;
    },
  };
}

/** A stored row as the Worker's schema reads it. */
const asRequest = (row: Row | undefined) =>
  ErasureRequestRowSchema.parse({
    ...row,
    personId: row?.['person_id'],
    allowNoAdmin: row?.['allow_no_admin'],
    allowEmptyLedger: row?.['allow_empty_ledger'],
    expectedMissing: row?.['expected_missing'],
    expectedCount: row?.['expected_count'],
    startedAt: row?.['started_at'],
    progressAt: row?.['progress_at'],
  });
const finished = (outcome: string, state = 'done'): Change => ({ state, outcome });

describe('erase:person', () => {
  it('shows who it is, asks how, and stores a request the Worker understands', async () => {
    const answers = ['10000001', 'delete'];
    const fx = setup(answers, () => finished('erased'));
    fx.person('20000002', 'admin');
    const id = fx.person('10000001', 'student');
    answers.push(id);
    expect(await erasePersonCommand(fx.deps)).toBe('ok');
    expect(fx.text()).toContain('Name: Synthetic Learner\nRoles: student');
    expect(asRequest(fx.requests()[0])).toMatchObject({
      kind: 'erase',
      personId: id,
      mode: 'hard_delete',
      allowNoAdmin: false,
    });
    expect(fx.questions).toHaveLength(3);
    // The log line has the request's ID and no name or login code.
    const line = fx.output.at(-1) ?? '';
    expect(line).toContain(`erase-person staging erased run ${fx.requests()[0]?.['id']}`);
    expect(line).not.toMatch(/Synthetic|10000001/);
    // The command itself changed nobody.
    expect(fx.sqlite.prepare('SELECT status FROM people WHERE id = ?').get(id)).toEqual({
      status: 'active',
    });
  });

  it('stores nothing unless every answer is exact', async () => {
    for (const answers of [
      ['10000001', ''],
      ['10000001', 'Delete'],
      ['10000001', 'anonymise', 'yes'],
      ['99999999'],
    ]) {
      const fx = setup(answers);
      fx.person('20000002', 'admin');
      fx.person('10000001', 'student');
      expect(await erasePersonCommand(fx.deps)).toBe('stopped');
      expect(fx.requests()).toEqual([]);
    }
  });

  it('needs a second phrase when no admin would remain', async () => {
    for (const [phrase, stored] of [
      ['no admin left', 0],
      ['NO ADMIN LEFT', 1],
    ] as const) {
      const answers = ['20000002', 'anonymise'];
      const fx = setup(answers, () => finished('erased'));
      answers.push(fx.person('20000002', 'admin'), phrase);
      await erasePersonCommand(fx.deps);
      expect(fx.requests()).toHaveLength(stored);
      if (stored === 1) expect(fx.requests()[0]).toMatchObject({ allow_no_admin: 1 });
    }
  });

  it('finds by person ID too, escapes a hostile name, and knows who is already erased', async () => {
    const fx = setup([]);
    const id = fx.person('', null, 'Evil\u001b[2J‮');
    const deps = { ...fx.deps, ask: async () => id };
    expect(await findPerson(fx.deps.operator.db, id)).toMatchObject({ roles: 'no account' });
    await expect(findPerson(fx.deps.operator.db, "x' OR 1=1")).rejects.toThrow('8 digits');
    await erasePersonCommand(deps);
    expect(fx.text()).toContain('\\u{1b}');
    expect(fx.text()).toContain('hidden characters');
    fx.sqlite
      .prepare(
        `UPDATE people SET status = 'deleted', full_name = NULL, gender = NULL, erased_at = 2`,
      )
      .run();
    await erasePersonCommand(deps);
    expect(fx.text()).toContain('already erased (deleted)');
    expect(fx.requests()).toEqual([]);
  });

  it('says so when the Worker refuses, is silent, or the request cannot be confirmed', async () => {
    const cases: { worker: () => Change; says: string; broken?: boolean }[] = [
      { worker: () => finished('daily_limit', 'refused'), says: 'five people were already erased' },
      { worker: () => ({}), says: 'No result yet. Check later with erasures:status' },
      { worker: () => ({}), broken: true, says: 'It may still be stored' },
    ];
    for (const { worker, says, broken } of cases) {
      const answers = ['10000001', 'anonymise'];
      const fx = setup(answers, worker);
      fx.person('20000002', 'admin');
      answers.push(fx.person('10000001', 'student'));
      if (broken === true) fx.breakApply();
      expect(await erasePersonCommand(fx.deps)).toBe('stopped');
      expect(fx.text()).toContain(says);
      expect(fx.text()).not.toContain('S3CRET');
    }
  });
});

describe('erasures:reconcile', () => {
  const counts = {
    ledger_entries: 3,
    to_erase: 2,
    missing: 0,
    unknown: 0,
    weaker: 0,
    no_admin_left: 0,
  };
  const worker =
    (found: Record<string, number>) =>
    (row: Row): Change =>
      row['kind'] === 'preview'
        ? { ...counts, ...found, ...finished('previewed') }
        : { erased: 2, ...finished('reconciled') };

  it('previews, then sends exactly the number the operator typed', async () => {
    const fx = setup(['2'], worker({}));
    expect(await reconcileCommand(fx.deps)).toBe('ok');
    expect(fx.requests().map(({ kind }) => kind)).toEqual(['preview', 'reconcile']);
    expect(asRequest(fx.requests()[0]).kind).toBe('preview');
    expect(asRequest(fx.requests()[1])).toMatchObject({
      expectedCount: 2,
      allowEmptyLedger: false,
      expectedMissing: 0,
      allowNoAdmin: false,
    });
    expect(fx.text()).toContain('People erased again: 2');
  });

  it('needs a phrase of its own for an empty ledger, missing entries and no admin left', async () => {
    const found = { ledger_entries: 0, to_erase: 0, missing: 4, no_admin_left: 1 };
    const phrases = ['0', 'THE LEDGER IS EMPTY', 'ADD 4 MISSING', 'NO ADMIN LEFT'];
    for (let wrong = 0; wrong < phrases.length; wrong += 1) {
      const answers = phrases.map((phrase, index) => (index === wrong ? 'x' : phrase));
      const fx = setup(answers, worker(found));
      expect(await reconcileCommand(fx.deps)).toBe('stopped');
      expect(fx.requests()).toHaveLength(1);
      expect(fx.text()).toContain('must stay closed');
    }
    const fx = setup([...phrases], worker(found));
    expect(await reconcileCommand(fx.deps)).toBe('ok');
    expect(asRequest(fx.requests()[1])).toMatchObject({
      allowEmptyLedger: true,
      expectedMissing: 4,
      allowNoAdmin: true,
    });
  });

  it('ends well without a second request when there is no difference', async () => {
    const fx = setup([], worker({ to_erase: 0 }));
    expect(await reconcileCommand(fx.deps)).toBe('ok');
    expect(fx.requests()).toHaveLength(1);
    expect(fx.text()).toContain('No difference');
  });

  it('never calls it "no difference" when the copy looks wrong or an erasure is weaker', async () => {
    const cases = [
      { found: { to_erase: 0, unknown: 3 }, phrase: 'THE COPY IS OLDER' },
      { found: { to_erase: 0, weaker: 2 }, phrase: '2 ONLY ANONYMISED' },
    ];
    for (const { found, phrase } of cases) {
      const refused = setup(['0', ''], worker(found));
      expect(await reconcileCommand(refused.deps)).toBe('stopped');
      expect(refused.text()).not.toContain('No difference');
      const accepted = setup(['0', phrase], worker(found));
      expect(await reconcileCommand(accepted.deps)).toBe('ok');
    }
    const noAdmin = setup([], worker({ to_erase: 0, no_admin_left: 1 }));
    expect(await reconcileCommand(noAdmin.deps)).toBe('ok');
    expect(noAdmin.text()).toContain('No active admin remains');
  });

  it('warns when nobody in the ledger is known, and stops while the service is open', async () => {
    const other = setup(['2', 'x'], worker({ unknown: 3 }));
    await reconcileCommand(other.deps);
    expect(other.text()).toContain('knows nobody in the ledger');
    const open = setup([], () => finished('service_open', 'refused'));
    expect(await reconcileCommand(open.deps)).toBe('stopped');
    expect(open.text()).toContain('Close it first');
    expect(open.requests()).toHaveLength(1);
  });

  it('says that the service must stay closed when the second step is refused', async () => {
    const fx = setup(['2'], (row) =>
      row['kind'] === 'preview' ? worker({})(row) : finished('count_changed', 'refused'),
    );
    expect(await reconcileCommand(fx.deps)).toBe('stopped');
    expect(fx.text()).toContain('must stay closed until');
  });
});

describe('erasures:status', () => {
  it('reads one request, and refuses anything that is not an ID', async () => {
    const answers = ['x'];
    const fx = setup(answers, () => ({
      ledger_entries: 1,
      to_erase: 1,
      missing: 0,
      unknown: 0,
      weaker: 0,
      erased: 1,
      ...finished('previewed'),
    }));
    await reconcileCommand(fx.deps);
    answers.push(String(fx.requests()[0]?.['id']));
    expect(await statusCommand(fx.deps)).toBe('ok');
    expect(fx.text()).toContain('People erased so far: 1');
    answers.push(hexId());
    expect(await statusCommand(fx.deps)).toBe('stopped');
    answers.push('nonsense');
    await expect(statusCommand(fx.deps)).rejects.toThrow('32 characters');
  });

  it('explains every outcome the Worker can store', () => {
    for (const outcome of OUTCOMES) expect(outcomeText(outcome)).not.toContain('Outcome:');
    expect(outcomeText('something_new')).toBe('Outcome: something_new');
    expect(outcomeText(null)).toContain('Not finished');
  });
});

describe('the stored statement', () => {
  it('does nothing when it arrives late or twice', () => {
    const fx = setup([]);
    const id = hexId();
    const store = (builtAt: number) => {
      const statement = requestStatement(id, { kind: 'preview' }, builtAt);
      fx.sqlite.prepare(statement.text).run(...(statement.params as SQLInputValue[]));
    };
    store(Date.now() - 11 * 60_000);
    expect(fx.requests()).toEqual([]);
    store(Date.now());
    store(Date.now());
    expect(fx.requests()).toHaveLength(1);
    expect(() => requestStatement('x', { kind: 'preview' }, 0)).toThrow(RangeError);
  });
});
