// Which access a restore gave back (T2.0b, D-131): the saved copy of the audit log's access entries, less
// those the restored database still holds, reduced to the final state of each link, role, account and
// password. Pure functions: no database and no files. Maintenance tooling (D-084): it may not import the
// audit module, so `access-list.test.ts` compares the actions here with the registry.

/** A refusal whose message is safe to show. */
export class AccessListError extends Error {
  override readonly name = 'AccessListError';
}

/** One audit entry, as stored. The details are the stored text, so a row compares exactly. */
export interface AccessEntry {
  readonly id: number;
  readonly at: number;
  readonly action: string;
  readonly subject: string;
  readonly details: string;
}

export interface AccessItem {
  readonly action:
    | 'unlink_guardian'
    | 'remove_teacher'
    | 'revoke_role'
    | 'disable_account'
    | 'refuse_password';
  readonly personId: string;
  readonly otherId: string | null;
  readonly role: string | null;
}

/** What an entry did: gave (`given`) or took away the access that `item` names. */
interface Effect {
  readonly given: boolean;
  readonly item: AccessItem;
}

const HEX_ID = /^[0-9a-f]{32}$/;
const TAKEN_ROLES = ['admin', 'teacher', 'parent'];

const text = (details: Readonly<Record<string, unknown>>, key: string): string => {
  const value = details[key];
  if (typeof value !== 'string') throw new AccessListError(`An entry has no ${key}.`);
  return value;
};
const idOf = (details: Readonly<Record<string, unknown>>, key: string): string => {
  const value = text(details, key);
  if (!HEX_ID.test(value)) throw new AccessListError(`An entry's ${key} is not an ID.`);
  return value;
};

type Read = (subject: string, details: Readonly<Record<string, unknown>>) => Effect;

const item = (
  action: AccessItem['action'],
  personId: string,
  more: Partial<Pick<AccessItem, 'otherId' | 'role'>> = {},
): AccessItem => ({ action, personId, otherId: null, role: null, ...more });

const link =
  (given: boolean): Read =>
  (subject, details) => ({
    given,
    item: item('unlink_guardian', idOf(details, 'guardianId'), { otherId: subject }),
  });
const teacher =
  (given: boolean): Read =>
  (subject, details) => ({
    given,
    item: item('remove_teacher', idOf(details, 'teacherId'), { otherId: subject }),
  });
const role = (subject: string, given: boolean, name: string): Effect => {
  if (!TAKEN_ROLES.includes(name)) throw new AccessListError('An entry names an unknown role.');
  return { given, item: item('revoke_role', subject, { role: name }) };
};
const status =
  (given: boolean): Read =>
  (subject) => ({ given, item: item('disable_account', subject) });
const password: Read = (subject) => ({ given: false, item: item('refuse_password', subject) });

/** Every audit action that gives or takes access. The test fails for a new action nobody has classified. */
export const ACCESS_EFFECTS: Readonly<Record<string, Read>> = {
  'guardian.linked': link(true),
  'guardian.unlinked': link(false),
  'section.teacher_assigned': teacher(true),
  'section.teacher_removed': teacher(false),
  'account.role_granted': (subject, details) => role(subject, true, text(details, 'role')),
  'account.role_revoked': (subject, details) => role(subject, false, text(details, 'role')),
  'admin.roles_changed': (subject, details) =>
    role(subject, text(details, 'change') === 'granted', text(details, 'role')),
  'admin.added': (subject) => role(subject, true, 'admin'),
  'admin.removed': (subject) => role(subject, false, 'admin'),
  'account.enabled': status(true),
  'admin.enabled': status(true),
  'account.disabled': status(false),
  'admin.disabled': status(false),
  'account.password_changed': password,
  'account.password_reset': password,
  'admin.reissued': password,
  'mfa.break_glass': password,
};

const same = ({ id, at, action, subject, details }: AccessEntry): string =>
  JSON.stringify([id, at, action, subject, details]);

/**
 * The entries the restore undid. Compared whole, not by ID: the restored log goes on from the restore
 * point, so new entries reuse the IDs of lost ones.
 */
export function undoneEntries(
  saved: readonly AccessEntry[],
  restored: readonly AccessEntry[],
): AccessEntry[] {
  const present = new Set(restored.map(same));
  return saved.filter((entry) => !present.has(same(entry)));
}

/** What to take away again: each link, role, account or password whose last undone entry took it. */
export function accessToTakeAway(undone: readonly AccessEntry[]): AccessItem[] {
  const final = new Map<string, Effect>();
  // By ID, not by time: one batch writes several entries in the same millisecond.
  for (const { action, subject, details } of [...undone].sort((a, b) => a.id - b.id)) {
    const read = Object.hasOwn(ACCESS_EFFECTS, action) ? ACCESS_EFFECTS[action] : undefined;
    if (read === undefined) throw new AccessListError('An entry has an unknown action.');
    const effect = read(subject, JSON.parse(details) as Record<string, unknown>);
    final.set(JSON.stringify(effect.item), effect);
  }
  return [...final.values()].filter(({ given }) => !given).map((effect) => effect.item);
}

// ---- The local file ----

/** The newest audit entry of any action: a database that still holds it was not restored since the copy. */
export interface NewestEntry {
  readonly id: number;
  readonly at: number;
  readonly requestId: string;
}

export interface SavedAccess {
  readonly environment: string;
  readonly savedAt: number;
  readonly newest: NewestEntry | null;
  readonly entries: readonly AccessEntry[];
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A row or a line of the file as an entry; anything unexpected is refused, and never quoted. */
export function parseEntry(value: unknown): AccessEntry {
  const refuse = (): never => {
    throw new AccessListError('An entry does not have the expected form.');
  };
  if (!isObject(value)) return refuse();
  const { id, at, action, subject, details } = value;
  if (!isCount(id) || !isCount(at) || typeof action !== 'string') return refuse();
  if (!Object.hasOwn(ACCESS_EFFECTS, action)) return refuse();
  if (typeof subject !== 'string' || !HEX_ID.test(subject)) return refuse();
  if (typeof details !== 'string' || details.length > 1024) return refuse();
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return refuse();
  }
  return isObject(parsed) ? { id, at, action, subject, details } : refuse();
}

export function parseNewest(value: unknown): NewestEntry {
  if (isObject(value)) {
    const { id, at, requestId } = value;
    if (isCount(id) && isCount(at) && typeof requestId === 'string' && HEX_ID.test(requestId)) {
      return { id, at, requestId };
    }
  }
  throw new AccessListError('The newest entry does not have the expected form.');
}

export const savedText = (saved: SavedAccess): string => `${JSON.stringify({ v: 1, ...saved })}\n`;

export function parseSaved(content: string): SavedAccess {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    value = null;
  }
  if (
    !isObject(value) ||
    value['v'] !== 1 ||
    typeof value['environment'] !== 'string' ||
    !isCount(value['savedAt']) ||
    value['newest'] === undefined ||
    !Array.isArray(value['entries'])
  ) {
    throw new AccessListError('This is not a file that access:save wrote.');
  }
  return {
    environment: value['environment'],
    savedAt: value['savedAt'],
    newest: value['newest'] === null ? null : parseNewest(value['newest']),
    entries: value['entries'].map(parseEntry),
  };
}
