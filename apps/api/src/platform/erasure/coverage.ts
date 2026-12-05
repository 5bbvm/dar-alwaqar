// The mechanical coverage check (D-089): every column that refers to a person, directly or through
// another person-linked column, must be declared by a registered erasure participant. Pure: the
// caller reads `pragma_foreign_key_list` for every table and passes the rows in, so the check runs
// on fixture lists in unit tests and on the migrated schema in workerd.
import type { ErasureParticipant } from './participant.ts';

export interface ForeignKey {
  /** The table that holds the referencing column. */
  readonly table: string;
  readonly column: string;
  readonly refTable: string;
  readonly refColumn: string;
}

/** The root every person link leads to. */
const PEOPLE_ID = 'people.id';

const keyOf = (table: string, column: string): string => `${table}.${column}`;

/**
 * Every column that references `people.id`, or references a column that is itself person-linked
 * (`account_roles.person_id` references `accounts.person_id`, which references `people.id`).
 */
export function personLinkedColumns(foreignKeys: readonly ForeignKey[]): ReadonlySet<string> {
  const linked = new Set<string>([PEOPLE_ID]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const fk of foreignKeys) {
      const key = keyOf(fk.table, fk.column);
      if (!linked.has(key) && linked.has(keyOf(fk.refTable, fk.refColumn))) {
        linked.add(key);
        grew = true;
      }
    }
  }
  linked.delete(PEOPLE_ID);
  return linked;
}

/** The problems found, one sentence each, naming the table and column. Empty means covered. */
export function checkCoverage(
  foreignKeys: readonly ForeignKey[],
  participants: readonly ErasureParticipant[],
): string[] {
  const problems: string[] = [];
  const declaredBy = new Map<string, string>();
  for (const participant of participants) {
    for (const { table, column } of participant.columns) {
      const key = keyOf(table, column);
      const earlier = declaredBy.get(key);
      if (earlier !== undefined) {
        problems.push(
          `${key} is declared by both ${earlier} and ${participant.name}: one participant owns a column`,
        );
      } else {
        declaredBy.set(key, participant.name);
      }
    }
  }
  for (const key of [...personLinkedColumns(foreignKeys)].sort()) {
    if (!declaredBy.has(key)) {
      problems.push(`${key} refers to a person and no erasure participant declares it`);
    }
  }
  return problems;
}
