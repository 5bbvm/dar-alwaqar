// The remote path of the operator commands (D-106): what is sent, what is refused, and both commands
// end to end against a stand-in for D1's REST API backed by the real migrations in node:sqlite. The
// stand-in binds strings only, as the API's reference types them. Synthetic data only.
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { PasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { sql } from '../../src/platform/db/sql.ts';
import { bootstrapAdmin } from './bootstrap.ts';
import { breakGlass, buildBreakGlassStatements, findTarget } from './break-glass.ts';
import { isBlocklistData } from './migrations.ts';
import {
  type Operator,
  openOperator,
  operationsLine,
  operatorArgs,
  uninterrupted,
} from './operator.ts';
import {
  assertSafeProcess,
  databaseIdOf,
  migrationNames,
  parseAccountId,
  parseEnvironment,
  parseToken,
  preflight,
  remoteDb,
  SPACING_MS,
  toRemote,
} from './remote-d1.ts';

const API_DIR = join(import.meta.dirname, '..', '..');
const CONFIG = join(API_DIR, 'wrangler.jsonc');
const MIGRATIONS = join(API_DIR, 'migrations');
const ACCOUNT = 'a'.repeat(32);
const TOKEN = 'synthetic-token-for-tests-only';
const DATABASE = '11111111-2222-3333-4444-555555555555';
const NAME = "Synthetic O'Admin";

const fakeHasher = async (): Promise<PasswordHasher> => ({
  hash: async (password) => `$fake$${Buffer.from(password).toString('hex')}`,
  verify: async (encoded, password) => encoded === `$fake$${Buffer.from(password).toString('hex')}`,
});
const noSleep = async (): Promise<void> => {};

function migrated(
  recorded: (name: string) => boolean = (name) => !isBlocklistData(name),
): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  for (const name of readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .filter((file) => !isBlocklistData(file))
    .sort()) {
    db.exec(readFileSync(join(MIGRATIONS, name), 'utf8'));
  }
  for (const name of migrationNames(MIGRATIONS).filter(recorded)) {
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
  }
  return db;
}

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
  readonly batch: { sql: string; params: string[] }[];
}

/** D1's query endpoint: runs up to `limit` statements of a write batch, then answers or drops. */
function api(
  db: DatabaseSync,
  options: { limit?: number; dropAfterWrite?: boolean; lateReads?: number } = {},
) {
  const sent: Sent[] = [];
  let staleReads = options.lateReads ?? 0;
  const send = (async (url: string, init: RequestInit) => {
    const { batch } = JSON.parse(String(init.body)) as { batch: Sent['batch'] };
    sent.push({ url, init, batch });
    const writes = batch.length > 1;
    if (!writes && sent.some((call) => call.batch.length > 1) && staleReads > 0) {
      staleReads -= 1;
      return Response.json({ success: true, errors: [], result: [{ success: true, results: [] }] });
    }
    const result = batch.slice(0, writes ? options.limit : undefined).map((item) => {
      for (const param of item.params) if (typeof param !== 'string') throw new Error('not text');
      return { success: true, results: db.prepare(item.sql).all(...item.params) };
    });
    if (writes && options.dropAfterWrite) throw new TypeError('connection reset');
    return Response.json({ success: true, errors: [], result });
  }) as typeof fetch;
  return { sent, send };
}
const open = (send: typeof fetch) =>
  remoteDb({ accountId: ACCOUNT, databaseId: DATABASE, token: TOKEN, fetch: send });

const count = (db: DatabaseSync, table: string): unknown =>
  db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'];

describe('Cloudflare’s request limit', () => {
  /** Answers with these statuses in turn, on a clock that only the waiting moves. */
  function paced(statuses: readonly number[], headers: Record<string, string> = {}) {
    const waits: number[] = [];
    const told: string[] = [];
    const bodies: string[] = [];
    let clock = 1_000_000;
    const db = remoteDb({
      accountId: ACCOUNT,
      databaseId: DATABASE,
      token: TOKEN,
      now: () => clock,
      tell: (text) => told.push(text),
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const status = statuses[bodies.length] ?? 200;
        bodies.push(String(init?.body));
        return Response.json(
          { success: status === 200, result: [{ success: true, results: [] }] },
          { status, headers },
        );
      }) as typeof fetch,
    });
    return { db, waits, bodies, told };
  }

  it('keeps the requests apart, so 1,200 never fit into five minutes', async () => {
    const { db, waits } = paced([]);
    for (let i = 0; i < 3; i += 1) await db.query(sql`SELECT 1`);
    expect(waits).toEqual([SPACING_MS, SPACING_MS]);
    expect((5 * 60_000) / SPACING_MS).toBeLessThan(1_200);
  });

  it('waits as long as a 429 asks and sends the same request again', async () => {
    const { db, waits, bodies, told } = paced([429], { 'retry-after': '120' });
    await db.apply([sql`SELECT ${'x'}`]);
    expect(waits).toEqual([121_000]);
    expect(told).toEqual([expect.stringContaining('wait up to 3 minutes')]);
    expect(bodies[1]).toBe(bodies[0]);
  });

  it('waits the whole block when the answer names no time, and gives up in the end', async () => {
    const { db, waits, bodies } = paced([429, 429, 429]);
    await expect(db.query(sql`SELECT 1`)).rejects.toThrow('429');
    expect(bodies).toHaveLength(3);
    expect(waits).toEqual([360_000, 360_000]);
  });
});

describe('rendering for the API', () => {
  it('binds text and writes integers and NULL as literals', () => {
    expect(toRemote(sql`SELECT ${'a?b'}, ${5}, ${null}, ${'x'}`)).toEqual({
      sql: 'SELECT ?, 5, NULL, ?',
      params: ['a?b', 'x'],
    });
    expect(() => toRemote(sql`SELECT ${'a\u0000'}`)).toThrow('control character');
    expect(() => toRemote(sql`SELECT ${1.5}`)).toThrow('integers');
  });

  it('keeps the ten-minute guard working: a stale break-glass run writes nothing', () => {
    const db = migrated();
    db.exec(`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
               VALUES ('${'b'.repeat(32)}', 'Synthetic', 'male', 'active', 1, 1);
             INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
               VALUES ('${'b'.repeat(32)}', '00000007', 'old', 0, 'active', 1, 1);
             INSERT INTO account_roles (person_id, role) VALUES ('${'b'.repeat(32)}', 'admin');`);
    const run = (now: number): void => {
      for (const statement of buildBreakGlassStatements({
        personId: 'b'.repeat(32),
        passwordHash: 'new',
        now,
        requestId: 'c'.repeat(32),
      })) {
        const { sql: text, params } = toRemote(statement);
        db.prepare(text).run(...params);
      }
    };
    run(Date.now() - 11 * 60_000);
    expect(count(db, 'audit_log')).toBe(0);
    run(Date.now());
    expect(count(db, 'audit_log')).toBe(1);
  });
});

describe('the request', () => {
  it('goes to the fixed address, refuses redirects, and sends one batch', async () => {
    const { sent, send } = api(migrated());
    await open(send).query(sql`SELECT ${'x'} AS v`);
    expect(sent[0]?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DATABASE}/query`,
    );
    expect(sent[0]?.init.method).toBe('POST');
    expect(sent[0]?.init.headers).toEqual({
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
    });
    expect(sent[0]?.init.redirect).toBe('error');
    expect(sent[0]?.init.signal).toBeInstanceOf(AbortSignal);
    expect(sent[0]?.batch).toEqual([{ sql: 'SELECT ? AS v', params: ['x'] }]);
  });

  it.each<[string, () => Promise<Response>]>([
    [
      'a refusal',
      async () =>
        Response.json(
          { success: false, errors: [{ code: 7500, message: `${NAME} ${TOKEN}` }], result: null },
          { status: 400 },
        ),
    ],
    [
      'a failed statement',
      async () =>
        Response.json({ success: true, errors: [], result: [{ success: false, error: NAME }] }),
    ],
    ['a short result', async () => Response.json({ success: true, errors: [], result: [] })],
    ['a page', async () => new Response(`<html>${NAME}</html>`, { status: 502 })],
    [
      'a network error',
      async () => {
        throw new TypeError(`failed ${ACCOUNT} ${TOKEN}`);
      },
    ],
  ])('reports %s without any of its content', async (_case, answer) => {
    const error = await open((() => answer()) as unknown as typeof fetch)
      .query(sql`SELECT 1`)
      .then(
        () => null,
        (reason: unknown) => reason as Error,
      );
    expect(error?.name).toBe('RemoteError');
    for (const secret of [NAME, TOKEN, ACCOUNT, DATABASE]) {
      expect(`${error?.message}${error?.stack}${String(error?.cause)}`).not.toContain(secret);
    }
  });

  it('shows the code of a refusal', async () => {
    const send = (async () =>
      Response.json(
        { success: false, errors: [{ code: 10000 }] },
        { status: 403 },
      )) as typeof fetch;
    await expect(open(send).query(sql`SELECT 1`)).rejects.toThrow('(403, code 10000)');
  });
});

describe('what is refused before a request', () => {
  it('inputs of the wrong shape', () => {
    expect(parseEnvironment('staging')).toBe('staging');
    for (const bad of ['', 'Production', 'prod', 'local'])
      expect(() => parseEnvironment(bad)).toThrow('staging or production');
    expect(() => parseAccountId('../x')).toThrow('32 lowercase hex');
    for (const bad of ['', 'short', `${TOKEN} `, `${TOKEN}\n`])
      expect(() => parseToken(bad)).toThrow('API token');
  });

  it('Node settings that would weaken or expose the connection', () => {
    expect(() => assertSafeProcess({ PATH: 'x', NODE_OPTIONS: '' }, [])).not.toThrow();
    for (const name of [
      'NODE_TLS_REJECT_UNAUTHORIZED',
      'NODE_OPTIONS',
      'NODE_EXTRA_CA_CERTS',
      'NODE_USE_ENV_PROXY',
      'NODE_USE_SYSTEM_CA',
      'NODE_DEBUG',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'https_proxy',
    ]) {
      expect(() => assertSafeProcess({ [name]: '0' }, [])).toThrow(name);
    }
    expect(() => assertSafeProcess({}, ['--inspect'])).toThrow('without Node options');
  });

  it('reads distinct, real database IDs from the committed configuration', () => {
    const staging = databaseIdOf(CONFIG, 'staging');
    const production = databaseIdOf(CONFIG, 'production');
    expect(staging).toMatch(/^[0-9a-f-]{36}$/);
    expect(staging).not.toBe(production);
  });
});

describe('preflight', () => {
  const names = migrationNames(MIGRATIONS).filter((name) => !isBlocklistData(name));

  it('accepts a database with this checkout and a matching clock', async () => {
    await expect(preflight(open(api(migrated()).send), names)).resolves.toBeUndefined();
  });

  it('refuses a clock over a minute away, in either direction', async () => {
    const db = open(api(migrated()).send);
    for (const skew of [-70_000, 70_000])
      await expect(preflight(db, names, () => Date.now() + skew)).rejects.toThrow('clock');
  });

  it('asks again after a slow answer, which would hide a wrong clock', async () => {
    const db = open(api(migrated()).send);
    const clock = (...offsets: number[]) => {
      let last = 0;
      return () => {
        last = offsets.shift() ?? last;
        return Date.now() + last;
      };
    };
    // Six minutes for the first answer; the clock is six minutes ahead.
    await expect(preflight(db, names, clock(0, 360_000, 360_000))).rejects.toThrow('clock differs');
    await expect(preflight(db, names, clock(-360_000, 0, 0))).resolves.toBeUndefined();
    await expect(preflight(db, names, clock(-720_000, -360_000, -360_000, 0))).rejects.toThrow(
      'too slowly',
    );
  });

  it('refuses missing, extra and different migrations', async () => {
    const db = open(api(migrated()).send);
    for (const list of [names.slice(1), [...names, '9999_x.sql'], names.map((n) => `x${n}`)])
      await expect(preflight(db, list)).rejects.toThrow('migrations differ');
  });

  it('refuses an API that does not bind text as text', async () => {
    const send = (async () =>
      Response.json({
        success: true,
        result: [{ success: true, results: [{ t: 'integer', v: 1, now: Date.now() }] }],
      })) as typeof fetch;
    await expect(preflight(open(send), names)).rejects.toThrow('does not bind text');
  });
});

describe('bootstrap on a deployed database', () => {
  const request = (send: typeof fetch) => ({
    announce: () => {},
    db: open(send),
    name: NAME,
    gender: 'female' as const,
    makeHasher: fakeHasher,
    sleep: noSleep,
  });

  it('creates the admin, with the name and hash only in bound values', async () => {
    const db = migrated();
    const { sent, send } = api(db);
    const result = await bootstrapAdmin(request(send));
    expect(result.outcome).toBe('created');
    expect(db.prepare('SELECT full_name FROM people').get()?.['full_name']).toBe(NAME);
    const texts = sent.flatMap((call) => call.batch.map((item) => item.sql)).join('\n');
    expect(texts).not.toContain('Synthetic');
    expect(texts).not.toContain('$fake$');
    if (result.outcome !== 'created') return;
    expect(texts).not.toContain(result.loginCode);
    expect(JSON.stringify(sent.map((call) => call.batch))).not.toContain(result.password);
    expect((await bootstrapAdmin(request(send))).outcome).toBe('admin_exists');
  });

  it('counts a run as created when only the answer was lost', async () => {
    const db = migrated();
    const { send } = api(db, { dropAfterWrite: true });
    expect((await bootstrapAdmin(request(send))).outcome).toBe('created');
  });

  it.each<[string, unknown]>([
    ['loginCode', '99999999'],
    ['mustChange', 0],
    ['status', 'disabled'],
    ['adminRole', 0],
    ['audited', 0],
    ['phase', 'active'],
    ['hash', '$fake$00'],
  ])('is uncertain when the stored %s is wrong', async (field, wrong) => {
    const { send } = api(migrated());
    const altered = (async (url: string, init: RequestInit) => {
      const response = await send(url, init);
      if (!String(init.body).includes('AS mustChange')) return response;
      const body = (await response.json()) as { result: { results: Record<string, unknown>[] }[] };
      const row = body.result[0]?.results[0];
      expect(row).toHaveProperty(field);
      if (row !== undefined) row[field] = wrong;
      return Response.json(body);
    }) as typeof fetch;
    expect((await bootstrapAdmin(request(altered))).outcome).toBe('uncertain');
  });

  it('announces the login code and person ID before anything is written', async () => {
    const db = migrated();
    const { send } = api(db);
    const seen: { loginCode: string; personId: string; people: unknown }[] = [];
    const result = await bootstrapAdmin({
      ...request(send),
      announce: (values) => seen.push({ ...values, people: count(db, 'people') }),
    });
    expect(result.outcome).toBe('created');
    expect(seen).toEqual([
      {
        loginCode: db.prepare('SELECT login_code AS c FROM accounts').get()?.['c'],
        personId: db.prepare('SELECT id FROM people').get()?.['id'],
        people: 0,
      },
    ]);
  });

  it('says why a refused write failed, and stays uncertain', async () => {
    const { send } = api(migrated());
    const readOnly = (async (url: string, init: RequestInit) =>
      String(init.body).includes('INSERT')
        ? Response.json(
            { success: false, errors: [{ code: 10000, message: NAME }] },
            { status: 403 },
          )
        : send(url, init)) as typeof fetch;
    expect(await bootstrapAdmin(request(readOnly))).toMatchObject({
      outcome: 'uncertain',
      problem: 'The database refused the request (403, code 10000).',
    });
  });

  it('waits for a late commit', async () => {
    const { send } = api(migrated(), { dropAfterWrite: true, lateReads: 2 });
    expect((await bootstrapAdmin(request(send))).outcome).toBe('created');
  });

  it('is uncertain, and shows no password, when the reads see nothing', async () => {
    const { send } = api(migrated(), { dropAfterWrite: true, lateReads: 3 });
    const result = await bootstrapAdmin(request(send));
    expect(result).toEqual({
      outcome: 'uncertain',
      requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
      loginCode: expect.stringMatching(/^[0-9]{8}$/),
      personId: expect.stringMatching(/^[0-9a-f]{32}$/),
      problem: 'The database request failed or timed out.',
    });
  });

  it.each([0, 1, 2, 3, 4])(
    'a run cut after statement %i is uncertain and can be repaired',
    async (limit) => {
      const db = migrated();
      const cut = await bootstrapAdmin(request(api(db, { limit }).send));
      expect(cut.outcome).toBe('uncertain');
      if (cut.outcome !== 'uncertain') return;
      const { send } = api(db);
      const again = await bootstrapAdmin(request(send));
      if (limit < 3) {
        expect(again.outcome).toBe('created');
      } else {
        // The role exists but not the MFA grant: break-glass repairs it with the printed login code.
        expect(again.outcome).toBe('admin_exists');
        const target = await findTarget(open(send), cut.loginCode);
        expect(target?.personId).toBe(cut.personId);
        if (target === null) return;
        const deps = { db: open(send), makeHasher: fakeHasher, sleep: noSleep };
        expect((await breakGlass(deps, target)).applied).toBe(true);
      }
      expect(
        db.prepare("SELECT count(*) AS n FROM account_roles WHERE role = 'admin'").get()?.['n'],
      ).toBe(1);
      expect(db.prepare('SELECT phase FROM mfa_state').all()).toEqual([
        { phase: 'awaiting_first_enrolment' },
      ]);
    },
  );
});

describe('openOperator', () => {
  const ask = (answers: string[]) => async (): Promise<string> => answers.shift() ?? '';
  const base = {
    local: { cwd: '.' },
    config: CONFIG,
    migrations: MIGRATIONS,
    env: {},
    execArgv: [],
  };

  it('stays local without --remote and asks nothing', async () => {
    const never = async (): Promise<string> => {
      throw new Error('asked');
    };
    const operator = await openOperator({
      ...base,
      remote: undefined,
      ask: never,
      askHidden: never,
    });
    expect(operator.environment).toBe('local');
  });

  it('opens a deployed database only after the typed name and the preflight', async () => {
    // openOperator compares with the real folder, the breached-password data included.
    const { sent, send } = api(migrated(() => true));
    const go = (typed: string): Promise<Operator> =>
      openOperator({
        ...base,
        remote: 'staging',
        fetch: send,
        askHidden: ask([ACCOUNT, TOKEN]),
        ask: ask([typed]),
      });
    for (const wrong of ['', 'production', 'Staging', 'staging '])
      await expect(go(wrong)).rejects.toThrow('Not confirmed');
    expect(sent).toHaveLength(0);
    expect((await go('staging')).environment).toBe('staging');
    expect(sent).toHaveLength(2);
  });

  it('refuses an unsafe process or a mixed target before asking for a secret', async () => {
    const askHidden = async (): Promise<string> => {
      throw new Error('asked for a secret');
    };
    const request = { ...base, remote: 'staging', ask: ask([]), askHidden };
    await expect(openOperator({ ...request, env: { NODE_OPTIONS: '-r x' } })).rejects.toThrow(
      'NODE_OPTIONS',
    );
    await expect(openOperator({ ...request, local: { cwd: '.', persistTo: 'x' } })).rejects.toThrow(
      '--persist-to',
    );
    await expect(openOperator({ ...request, remote: 'prod' })).rejects.toThrow(
      'staging or production',
    );
  });

  it('writes a log line that names no one', () => {
    expect(
      operationsLine('bootstrap-admin', 'staging', 'd'.repeat(32), 'created', new Date(0)),
    ).toBe(
      `Operations log: 1970-01-01T00:00:00.000Z bootstrap-admin staging created run ${'d'.repeat(32)}\n`,
    );
  });
});

describe('the command line and the interrupt guard', () => {
  it('reads the two options and never echoes anything else', () => {
    expect(operatorArgs(['--remote', 'staging'])).toEqual({
      persistTo: undefined,
      remote: 'staging',
    });
    for (const bad of [[TOKEN], ['--token', TOKEN], [`--token=${TOKEN}`]]) {
      expect(() => operatorArgs(bad)).toThrow(/^Usage: /);
      expect(() => operatorArgs(bad)).not.toThrow(TOKEN);
    }
  });

  it('ignores Ctrl+C only while the work runs, also when it fails', async () => {
    const signals = new EventEmitter();
    const listeners = (): number => signals.listenerCount('SIGINT');
    const target = signals as unknown as NodeJS.Process;
    expect(await uninterrupted(async () => listeners(), target)).toBe(1);
    expect(listeners()).toBe(0);
    await expect(
      uninterrupted(async () => {
        throw new Error('failed');
      }, target),
    ).rejects.toThrow('failed');
    expect(listeners()).toBe(0);
  });
});
