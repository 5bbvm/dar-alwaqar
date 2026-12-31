// The account holder's two commands around a restore (T2.0b, D-131). `access:save` copies the audit log's
// access entries to a file while the old database still answers; `access:reapply` compares the copy with the
// restored database and stores what to take away again, which the Worker carries out while the service is
// closed. Neither changes anyone's access itself. Maintenance tooling (D-084): `access-requests.test.ts`
// checks the stored rows against the module's schema.
import { randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import {
  ACCESS_EFFECTS,
  type AccessEntry,
  type AccessItem,
  accessToTakeAway,
  type NewestEntry,
  parseEntry,
  parseNewest,
  type SavedAccess,
  undoneEntries,
} from './access-list.ts';
import type { CommandDeps, CommandResult } from './erasure-requests.ts';
import { applyAndConfirm, type MaintenanceDb } from './maintenance-db.ts';
import { operationsLine, uninterrupted } from './operator.ts';

const MINUTE = 60_000;
const PAGE = 2_000;
/** One statement carries the whole list, so the Worker never sees a part of it. More than this: stop and ask. */
export const MAX_ITEMS = 500;
/** A stored statement that arrives later than this after it was built does nothing. */
const SUBMIT_VALID_MS = 10 * MINUTE;
const POLL_MS = 15_000;
/** Covers five runs, one killed run and the wait for the first. */
const WAIT_MS = 40 * MINUTE;
const CLOSED_PHRASE = 'THE SERVICE IS CLOSED';
const RESTORED_PHRASE = 'RESTORED AFTER THE COPY';

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const dbNow = sql`CAST(strftime('%s', 'now') AS INTEGER) * 1000`;

/** Every entry about access, the oldest first. */
export async function readAccessEntries(db: MaintenanceDb): Promise<AccessEntry[]> {
  const actions = JSON.stringify(Object.keys(ACCESS_EFFECTS));
  const entries: AccessEntry[] = [];
  for (let after = 0; ; ) {
    const rows = await db.query(
      sql`SELECT id, occurred_at AS at, action, subject_id AS subject, details FROM audit_log
          WHERE id > ${after} AND action IN (SELECT value FROM json_each(${actions}))
          ORDER BY id LIMIT ${PAGE}`,
    );
    entries.push(...rows.map(parseEntry));
    after = entries.at(-1)?.id ?? after;
    if (rows.length < PAGE) return entries;
  }
}

async function newestEntry(db: MaintenanceDb): Promise<NewestEntry | null> {
  const [row] = await db.query(
    sql`SELECT id, occurred_at AS at, request_id AS requestId FROM audit_log ORDER BY id DESC LIMIT 1`,
  );
  return row === undefined ? null : parseNewest(row);
}

/** Whether the log still holds everything the copy saw: no restore since, or none that lost an entry. */
async function lostNothing(db: MaintenanceDb, newest: NewestEntry | null): Promise<boolean> {
  if (newest === null) return true;
  const { id, at, requestId } = newest;
  const rows = await db.query(
    sql`SELECT 1 AS found FROM audit_log
        WHERE id = ${id} AND occurred_at = ${at} AND request_id = ${requestId}`,
  );
  return rows.length > 0;
}

/** The Worker compares with the erasure ledger only while the service is closed: a fresh result proves it. */
async function closedLately(db: MaintenanceDb): Promise<boolean> {
  const rows = await db.query(
    sql`SELECT 1 AS found FROM erasure_requests
        WHERE kind IN ('preview', 'reconcile') AND state = 'done'
          AND finished_at > ${dbNow} - ${6 * 60 * MINUTE} LIMIT 1`,
  );
  return rows.length > 0;
}

export async function saveCommand(
  deps: CommandDeps,
  write: (saved: SavedAccess) => void,
): Promise<CommandResult> {
  const { say, ask, operator } = deps;
  const now = deps.now ?? Date.now;
  if (!(await closedLately(operator.db))) {
    say(
      'No erasure comparison finished in the last 6 hours, so nothing proves that the service is closed. A change made after this copy would be missed. Go on only if you closed it in the dashboard.\n',
    );
    if ((await ask(`Type "${CLOSED_PHRASE}" to continue: `)).trim() !== CLOSED_PHRASE) {
      say('Not confirmed; nothing was saved.\n');
      return 'stopped';
    }
  }
  const entries = await readAccessEntries(operator.db);
  // Read as `reapply` will: an entry it could not read must show now, while the old database still answers.
  accessToTakeAway(entries);
  const newest = await newestEntry(operator.db);
  write({ environment: operator.environment, savedAt: now(), newest, entries });
  say(
    `${entries.length} entries about access saved. The file holds IDs and no names. Delete it at the end of the restore.\n`,
  );
  say(
    operationsLine('access-save', operator.environment, randomId(), 'confirmed', new Date(now())),
  );
  return 'ok';
}

const TEXT: Readonly<Record<AccessItem['action'], string>> = {
  unlink_guardian: 'Parents to unlink from a child',
  remove_teacher: 'Teachers to remove from a section',
  revoke_role: 'Roles to take away',
  disable_account: 'Accounts to disable',
  refuse_password: 'Old passwords to refuse',
};

const describe = (items: readonly AccessItem[]): string =>
  Object.entries(TEXT)
    .map(([action, text]) => `  ${text}: ${items.filter((one) => one.action === action).length}\n`)
    .join('');

export interface IdentifiedItem extends AccessItem {
  readonly id: string;
}

/** The list in one statement, in place of any earlier one. The database's clock sets the time. */
export function listStatements(items: readonly IdentifiedItem[], builtAt: number): SqlStatement[] {
  const rows = JSON.stringify(
    items.map(({ id, action, personId, otherId, role }) => [id, action, personId, otherId, role]),
  );
  const inTime = sql`${dbNow} <= ${builtAt + SUBMIT_VALID_MS}`;
  return [
    sql`DELETE FROM access_requests WHERE ${inTime}`,
    sql`INSERT INTO access_requests (id, action, person_id, other_id, role, state, requested_at)
        SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, 'pending', ${dbNow}
        FROM json_each(${rows})
        WHERE ${inTime} AND NOT EXISTS (SELECT 1 FROM access_requests)`,
  ];
}

interface Progress {
  readonly pending: number;
  readonly states: ReadonlyMap<string, number>;
}

/** What needs a person: shown one by one, with the IDs the runbook asks for. */
const ADMIN_PASSWORD = 'admin_password';
const PROBLEMS: Readonly<Record<string, string>> = {
  last_admin:
    'Kept, because no other active admin would remain. This access had been taken away: see restore.md before opening',
  in_use: 'Kept, because the person still has a child or a section',
  [ADMIN_PASSWORD]:
    'An active admin whose password was replaced since. The old one works again once they enrol, so they must change it first (restore.md)',
  malformed: 'Refused: this version of the app does not know it',
  expired: 'Refused: not finished within an hour. Is the app deployed and running?',
  service_open: 'Refused: the service is open',
};

async function progressOf(db: MaintenanceDb): Promise<Progress> {
  const rows = await db.query(
    sql`SELECT state, count(*) AS n FROM access_requests GROUP BY state ORDER BY state`,
  );
  const states = new Map(rows.map(({ state, n }) => [String(state), Number(n)]));
  return { pending: states.get('pending') ?? 0, states };
}

async function report(deps: CommandDeps, { states }: Progress): Promise<boolean> {
  const { say, operator } = deps;
  say(`Taken away: ${states.get('done') ?? 0}\n`);
  say(`Nothing to take away any more: ${states.get('unchanged') ?? 0}\n`);
  const problems = await operator.db.query(
    sql`SELECT action, person_id AS personId, role, state FROM access_requests
        WHERE state NOT IN ('done', 'unchanged') ORDER BY state, id`,
  );
  for (const { action, personId, role, state } of problems) {
    const text = PROBLEMS[String(state)] ?? String(state);
    say(`${text}: ${action}${role === null ? '' : ` ${role}`}, person ${personId}\n`);
  }
  // An admin's password is a task for after opening, and opens nothing until then.
  return problems.every(({ state }) => state === ADMIN_PASSWORD);
}

export async function reapplyCommand(
  deps: CommandDeps,
  saved: SavedAccess,
): Promise<CommandResult> {
  const { say, ask, operator } = deps;
  const { db, environment } = operator;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? pause;
  const stop = (text: string): CommandResult => {
    say(`${text}\n`);
    return 'stopped';
  };
  if (saved.environment !== environment) {
    return stop(`This file is from ${saved.environment}, not from ${environment}.`);
  }
  if (!(await closedLately(db))) {
    return stop('Run erasures:reconcile first, while the service is closed (erasure.md).');
  }
  if (await lostNothing(db, saved.newest)) {
    say(
      'This database still holds the newest entry of the copy. Either it was not restored after access:save, or nothing at all was logged since the restore point. If the copy was made after the restore, it is useless: stop, and read restore.md about a copy made too late.\n',
    );
    if ((await ask(`Type "${RESTORED_PHRASE}" to continue: `)).trim() !== RESTORED_PHRASE) {
      return stop('Not confirmed; nothing was stored. The service must stay closed.');
    }
  }
  const undone = undoneEntries(saved.entries, await readAccessEntries(db));
  const items = accessToTakeAway(undone);
  say(
    `Saved ${new Date(saved.savedAt).toISOString()}: ${saved.entries.length} entries about access. The restore undid ${undone.length} of them.\n`,
  );
  if (items.length === 0) {
    say('No access to take away again.\n');
    say(operationsLine('access-reapply', environment, randomId(), 'nothing', new Date(now())));
    return 'ok';
  }
  say(describe(items));
  if (items.length > MAX_ITEMS) {
    return stop(`More than ${MAX_ITEMS} changes. Nothing was stored: stop and ask.`);
  }
  const phrase = `TAKE AWAY ${items.length}`;
  if ((await ask(`Type "${phrase}" to continue: `)).trim() !== phrase) {
    return stop('Not confirmed; nothing was stored. The service must stay closed.');
  }
  const [first = randomId(), ...others] = items.map(() => randomId());
  const identified = items.map((one, index) => ({ ...one, id: [first, ...others][index] ?? '' }));
  const { confirmed, problem } = await uninterrupted(() =>
    applyAndConfirm(
      db,
      listStatements(identified, now()),
      sql`SELECT count(*) AS n FROM access_requests
          WHERE EXISTS (SELECT 1 FROM access_requests WHERE id = ${first})`,
      async ({ n }) => n === items.length,
      sleep,
    ),
  );
  const log = (outcome: string): void =>
    say(operationsLine('access-reapply', environment, first, outcome, new Date(now())));
  if (!confirmed) {
    say(`${problem ?? 'The list could not be confirmed.'}\nRun the same command again.\n`);
    log('uncertain');
    return 'stopped';
  }
  say(
    'The list is stored. The app looks for it every five minutes; waiting.\nCtrl+C only stops the waiting, not the list.\n',
  );
  for (const deadline = now() + WAIT_MS; now() < deadline; ) {
    await sleep(POLL_MS);
    // A failed read is no result: the next one may succeed.
    const progress = await progressOf(db).catch(() => null);
    if (progress === null || progress.pending > 0) continue;
    const settled = await report(deps, progress);
    log(settled ? 'done' : 'unfinished');
    if (settled) return 'ok';
    return stop('Read restore.md about what is listed above. The service must stay closed.');
  }
  log('uncertain');
  return stop('No result yet. Run the same command again: repeating it is safe.');
}
