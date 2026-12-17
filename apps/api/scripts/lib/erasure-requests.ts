// The account holder's erasure commands (T0.8d, D-107): they store a request, and the Worker carries it
// out within five minutes, with the same code, checks and audit entry as any other erasure. The
// commands never change a person themselves. Maintenance tooling (D-084): it may not import the
// module's schemas, so `erasure-requests.test.ts` checks the stored rows against them.
import { randomId } from '../../src/platform/crypto/tokens.ts';
import { sql } from '../../src/platform/db/sql.ts';
import { displayName } from './break-glass.ts';
import { applyAndConfirm, type MaintenanceDb, RemoteError, type Row } from './maintenance-db.ts';
import { type Operator, operationsLine, uninterrupted } from './operator.ts';

const HEX_ID = /^[0-9a-f]{32}$/;
const LOGIN_CODE = /^[0-9]{8}$/;
const MINUTE = 60_000;
/** A request the Worker has not begun within an hour never runs. */
const REQUEST_VALID_MS = 60 * MINUTE;
/** A stored statement that arrives later than this after it was built does nothing. */
const SUBMIT_VALID_MS = 10 * MINUTE;
const POLL_MS = 15_000;
/** Covers the wait for the next run, one killed run and its ten minutes. */
const WAIT_MS = 20 * MINUTE;

export interface Terminal {
  say(text: string): void;
  ask(question: string): Promise<string>;
}

export interface CommandDeps extends Terminal {
  readonly operator: Operator;
  /** Replaceable in tests. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/** Whether the command did what it was asked; otherwise the CLI exits with an error code. */
export type CommandResult = 'ok' | 'stopped';

export interface NewRequest {
  readonly kind: 'erase' | 'preview' | 'reconcile';
  readonly personId?: string;
  readonly mode?: 'anonymise' | 'hard_delete';
  readonly allowNoAdmin?: boolean;
  readonly allowEmptyLedger?: boolean;
  readonly expectedMissing?: number;
  readonly expectedCount?: number;
}

const flag = (value: boolean | undefined): number => (value === true ? 1 : 0);

/** The INSERT for a request. The database's clock sets its times, so a wrong local clock cannot. */
export function requestStatement(id: string, request: NewRequest, builtAt: number) {
  if (!HEX_ID.test(id)) throw new RangeError('The request ID is 32 lowercase hex.');
  const dbNow = sql`CAST(strftime('%s', 'now') AS INTEGER) * 1000`;
  return sql`INSERT INTO erasure_requests (id, kind, person_id, mode, allow_no_admin,
               allow_empty_ledger, expected_missing, expected_count, created_at, expires_at, state)
      SELECT ${id}, ${request.kind}, ${request.personId ?? null}, ${request.mode ?? null},
             ${flag(request.allowNoAdmin)}, ${flag(request.allowEmptyLedger)},
             ${request.expectedMissing ?? 0}, ${request.expectedCount ?? null},
             ${dbNow}, ${dbNow} + ${REQUEST_VALID_MS}, 'pending'
      WHERE ${dbNow} <= ${builtAt + SUBMIT_VALID_MS}
        AND NOT EXISTS (SELECT 1 FROM erasure_requests WHERE id = ${id})`;
}

export interface RequestStatus {
  readonly kind: string;
  readonly state: string;
  readonly outcome: string | null;
  readonly entries: number | null;
  readonly toErase: number | null;
  readonly missing: number | null;
  readonly unknown: number | null;
  readonly weaker: number | null;
  readonly noAdminLeft: boolean;
  readonly erased: number;
}

const WORD = /^[a-z_]{1,40}$/;
const word = (row: Row, key: string): string => {
  const value = row[key];
  if (typeof value !== 'string' || !WORD.test(value)) throw new Error(`Unexpected ${key}.`);
  return value;
};
const count = (row: Row, key: string): number | null => {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Unexpected ${key}.`);
  }
  return value;
};

const statusQuery = (id: string) =>
  sql`SELECT kind, state, outcome, ledger_entries AS entries, to_erase AS toErase, missing, unknown, weaker,
             no_admin_left AS noAdminLeft, erased
      FROM erasure_requests WHERE id = ${id}`;

function parseStatus(row: Row): RequestStatus {
  return {
    kind: word(row, 'kind'),
    state: word(row, 'state'),
    outcome: row['outcome'] === null ? null : word(row, 'outcome'),
    entries: count(row, 'entries'),
    toErase: count(row, 'toErase'),
    missing: count(row, 'missing'),
    unknown: count(row, 'unknown'),
    weaker: count(row, 'weaker'),
    noAdminLeft: count(row, 'noAdminLeft') === 1,
    erased: count(row, 'erased') ?? 0,
  };
}

export async function readStatus(db: MaintenanceDb, id: string): Promise<RequestStatus | null> {
  if (!HEX_ID.test(id)) throw new RemoteError('A request ID is 32 characters, 0-9 and a-f.');
  const [row] = await db.query(statusQuery(id));
  return row === undefined ? null : parseStatus(row);
}

/** What each outcome means for the operator. An unknown one is shown as it is. */
const OUTCOME_TEXT: Readonly<Record<string, string>> = {
  erased: 'The person was erased, and the erasure is in the ledger.',
  already_erased: 'The person was already erased this way, and the erasure is in the ledger.',
  previewed: 'The comparison is ready. Nothing was erased.',
  reconciled: 'Every erasure in the ledger holds in the database again.',
  expired:
    'Refused: it did not begin, or erased nobody more, for an hour. Is the app deployed and running?',
  malformed: 'Refused: this version of the app does not know the request.',
  failed:
    'Stopped: five runs ended without a result. Something may have been erased: look the person up with erase:person, and look for job.failed in the Worker logs.',
  service_open: 'Refused: the service is open. Close it first (docs/operations/erasure.md).',
  service_closed: 'Refused: the service is closed. A single person is erased while it is open.',
  daily_limit: 'Refused: five people were already erased in the last 24 hours.',
  unknown_person: 'Refused: nobody has this ID.',
  erased_otherwise: 'Refused: the person was already erased in the other way.',
  no_admin_left: 'Refused: no active admin would remain.',
  count_changed: 'Refused: the number of people is not the one you typed. Run the preview again.',
  ledger_empty: 'Refused: the ledger is empty.',
  missing_from_ledger: 'Refused: some erasures are missing from the ledger.',
  superseded: 'Cancelled: a newer comparison replaced it. If it had begun, part of it may be done.',
};
export const outcomeText = (outcome: string | null): string =>
  outcome === null ? 'Not finished yet.' : (OUTCOME_TEXT[outcome] ?? `Outcome: ${outcome}`);

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Stores the request, shows its ID, and waits for the Worker. Null: no result within the wait. */
async function submitAndWait(
  deps: CommandDeps,
  command: string,
  request: NewRequest,
): Promise<RequestStatus | null> {
  const { db, environment } = deps.operator;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? pause;
  const id = randomId();
  const { confirmed, problem } = await uninterrupted(() =>
    applyAndConfirm(
      db,
      [requestStatement(id, request, now())],
      statusQuery(id),
      async (row) => parseStatus(row).kind === request.kind,
      sleep,
    ),
  );
  const log = (outcome: string): void =>
    deps.say(operationsLine(command, environment, id, outcome, new Date(now())));
  if (!confirmed) {
    deps.say(`${problem ?? 'The request could not be confirmed.'}\n`);
    deps.say(`It may still be stored. Check with erasures:status and the ID ${id}.\n`);
    log('uncertain');
    return null;
  }
  deps.say(
    `Request ${id} is stored. The app looks for requests every five minutes; waiting.\nCtrl+C only stops the waiting, not the request.\n`,
  );
  for (const deadline = now() + WAIT_MS; now() < deadline; ) {
    await sleep(POLL_MS);
    // A failed read is no result: the next one may succeed.
    const status = await readStatus(db, id).catch(() => null);
    if (status !== null && status.state !== 'pending') {
      deps.say(`${outcomeText(status.outcome)}\n`);
      log(status.outcome ?? status.state);
      return status;
    }
  }
  deps.say(`No result yet. Check later with erasures:status and the ID ${id}.\n`);
  log('uncertain');
  return null;
}

// ---- erase:person ----

export interface Person {
  readonly personId: string;
  readonly name: string | null;
  readonly status: string;
  readonly roles: string;
  readonly otherAdmins: number;
}

/** The person with this login code or person ID, or null. */
export async function findPerson(db: MaintenanceDb, typed: string): Promise<Person | null> {
  const value = typed.trim();
  if (!LOGIN_CODE.test(value) && !HEX_ID.test(value)) {
    throw new RemoteError('Type a login code (8 digits) or a person ID (32 characters).');
  }
  const matches = LOGIN_CODE.test(value)
    ? sql`p.id = (SELECT person_id FROM accounts WHERE login_code = ${value})`
    : sql`p.id = ${value}`;
  const [row] = await db.query(
    sql`SELECT p.id AS personId, p.full_name AS name, p.status AS status,
               COALESCE((SELECT group_concat(r.role, ', ') FROM account_roles r
                         WHERE r.person_id = p.id), CASE WHEN EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id)
                             THEN 'an account with no role' ELSE 'no account' END) AS roles,
               (SELECT count(*) FROM accounts a
                JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
                WHERE a.status = 'active' AND a.person_id <> p.id) AS otherAdmins
        FROM people p WHERE ${matches}`,
  );
  if (row === undefined) return null;
  const { personId, name, roles } = row;
  if (typeof personId !== 'string' || !HEX_ID.test(personId)) throw new Error('Unexpected ID.');
  if (name !== null && typeof name !== 'string') throw new Error('Unexpected name.');
  if (typeof roles !== 'string' || !/^[a-z, ]{1,80}$/.test(roles)) {
    throw new Error('Unexpected roles.');
  }
  const otherAdmins = count(row, 'otherAdmins') ?? 0;
  return { personId, name, status: word(row, 'status'), roles, otherAdmins };
}

const NO_ADMIN = 'NO ADMIN LEFT';
const typedExactly = (answer: string, expected: string): boolean => answer.trim() === expected;

export async function erasePersonCommand(deps: CommandDeps): Promise<CommandResult> {
  const { say, ask, operator } = deps;
  const stop = (text: string): CommandResult => {
    say(`${text}\n`);
    return 'stopped';
  };
  const person = await findPerson(operator.db, await ask('Login code or person ID: '));
  if (person === null) return stop('Nobody found; nothing was changed.');
  if (person.status !== 'active' || person.name === null) {
    return stop(`This person is already erased (${person.status}); nothing was changed.`);
  }
  const shown = displayName(person.name);
  say(`Name: ${shown.text}\nRoles: ${person.roles}\nPerson ID: ${person.personId}\n`);
  if (shown.altered) say('Warning: the stored name contains hidden characters, shown escaped.\n');
  say(
    'Erasing cannot be undone.\n  anonymise: removes the name, the account and all free text; the history stays without a name.\n  delete: also removes the history about this person.\n',
  );
  const how = (await ask('Type "anonymise" or "delete": ')).trim();
  if (how !== 'anonymise' && how !== 'delete') return stop('Not confirmed; nothing was changed.');
  if (!typedExactly(await ask('Type the person ID to continue: '), person.personId)) {
    return stop('Not confirmed; nothing was changed.');
  }
  const allowNoAdmin = person.otherAdmins === 0;
  if (allowNoAdmin) {
    say(
      'No active admin would remain: nobody could manage accounts until bootstrap:admin is run.\n',
    );
    if (!typedExactly(await ask(`Type "${NO_ADMIN}" to continue: `), NO_ADMIN)) {
      return stop('Not confirmed; nothing was changed.');
    }
  }
  const status = await submitAndWait(deps, 'erase-person', {
    kind: 'erase',
    personId: person.personId,
    mode: how === 'delete' ? 'hard_delete' : 'anonymise',
    allowNoAdmin,
  });
  return status?.state === 'done' ? 'ok' : 'stopped';
}

// ---- erasures:reconcile ----

const describeCounts = (status: RequestStatus): string =>
  [
    `  People in the ledger:                      ${status.entries}`,
    `  People to erase again:                     ${status.toErase}`,
    `  Erasures missing from the ledger:          ${status.missing}`,
    `  In the ledger but not in this database:    ${status.unknown}`,
    `  Deleted in the ledger, only anonymised here: ${status.weaker}`,
    '',
  ].join('\n');

export async function reconcileCommand(deps: CommandDeps): Promise<CommandResult> {
  const { say, ask } = deps;
  say('Step 1 of 2: compare. This erases nothing, and cancels every other waiting request.\n');
  const preview = await submitAndWait(deps, 'erasures-preview', { kind: 'preview' });
  if (preview?.outcome !== 'previewed') return 'stopped';
  say(describeCounts(preview));
  const nobodyKnown = preview.entries !== 0 && preview.unknown === preview.entries;
  const unrepairable = (preview.weaker ?? 0) > 0;
  const settled = preview.toErase === 0 && preview.missing === 0;
  if (preview.noAdminLeft) say('No active admin remains, or would remain: see bootstrap:admin.\n');
  if (settled && preview.entries !== 0 && !nobodyKnown && !unrepairable) {
    say('No difference: every erasure in the ledger holds in the database. Nothing to repeat.\n');
    return 'ok';
  }
  say('Step 2 of 2: repeat the erasures. This cannot be undone.\n');
  const phrase = async (text: string, expected: string): Promise<boolean> => {
    say(`${text}\n`);
    return typedExactly(await ask(`Type "${expected}" to continue: `), expected);
  };
  const confirmed =
    typedExactly(
      await ask('Type the number of people to erase again: '),
      String(preview.toErase),
    ) &&
    (!nobodyKnown ||
      (await phrase(
        'This database knows nobody in the ledger. That is right only if the copy is older than all of them. Otherwise it is the wrong bucket or the wrong copy.',
        'THE COPY IS OLDER',
      ))) &&
    (!unrepairable ||
      (await phrase(
        'Some people should be deleted but are only anonymised here. This tool cannot repair that.',
        `${preview.weaker} ONLY ANONYMISED`,
      ))) &&
    (preview.entries !== 0 ||
      (await phrase(
        'The ledger is empty. If anyone was ever erased, it was lost: stop and investigate.',
        'THE LEDGER IS EMPTY',
      ))) &&
    (preview.missing === 0 ||
      (await phrase(
        'Some erasures are missing from the ledger, so others may be missing too.',
        `ADD ${preview.missing} MISSING`,
      ))) &&
    (!preview.noAdminLeft ||
      (await phrase('No active admin would remain. Run bootstrap:admin afterwards.', NO_ADMIN)));
  if (!confirmed) {
    say('Not confirmed; nobody was erased. The service must stay closed.\n');
    return 'stopped';
  }
  const result = await submitAndWait(deps, 'erasures-reconcile', {
    kind: 'reconcile',
    expectedCount: preview.toErase ?? 0,
    allowEmptyLedger: preview.entries === 0,
    expectedMissing: preview.missing ?? 0,
    allowNoAdmin: preview.noAdminLeft,
  });
  if (result?.outcome === 'reconciled') {
    say(`People erased again: ${result.erased}\n`);
    if (unrepairable) say(`Still only anonymised, not deleted: ${preview.weaker}\n`);
    return 'ok';
  }
  say('The service must stay closed until this command ends without a difference.\n');
  return 'stopped';
}

// ---- erasures:status ----

export async function statusCommand(deps: CommandDeps): Promise<CommandResult> {
  const status = await readStatus(deps.operator.db, (await deps.ask('Request ID: ')).trim());
  if (status === null) {
    deps.say('No such request. A finished one is deleted after 24 hours.\n');
    return 'stopped';
  }
  deps.say(`${status.kind}, ${status.state}. ${outcomeText(status.outcome)}\n`);
  if (status.entries !== null) deps.say(describeCounts(status));
  if (status.erased > 0) deps.say(`People erased so far: ${status.erased}\n`);
  return 'ok';
}
