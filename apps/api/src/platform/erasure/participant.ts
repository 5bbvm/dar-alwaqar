// The erasure port (D-089). Platform declares the interface; every module that holds person-linked
// rows implements it and the composition root hands the implementations to `people`, which runs
// them in one batch (D-070). People never imports another module: it sees only this port.
import type { SqlStatement } from '../db/sql.ts';

/**
 * How a column relates to the person it names:
 * - `subject`: the person is the data subject. Anonymising clears the row's free text and keeps the
 *   row; a hard delete removes the row.
 * - `actor`: the person only recorded the row (a teacher, an examiner). The row is kept untouched
 *   and the ID resolves to the person's tombstone.
 * - `reference`: an ID-only record kept by D-070 (the audit log).
 */
export type ColumnKind = 'subject' | 'actor' | 'reference';

export interface ErasureColumn {
  readonly table: string;
  readonly column: string;
  readonly kind: ColumnKind;
  /**
   * `subject` only: the free-text columns of this table that anonymising must clear, because they
   * may name the child. Every one gets a planted marker in the participant's fixture.
   */
  readonly freeText?: readonly string[];
}

export interface ErasureParticipant {
  /** The participant's name as recorded in the erasure's audit entry. */
  readonly name: string;
  /** Every person-linked column the participant's tables hold, with its kind. */
  readonly columns: readonly ErasureColumn[];
  /**
   * The statements that erase the person from this participant's tables, keeping subject history
   * linked. May read first (for example the account's login code). Runs nothing itself.
   */
  anonymise(personId: string): Promise<readonly SqlStatement[]>;
  /** As `anonymise`, and also removes the rows where the person is the subject. */
  hardDelete(personId: string): Promise<readonly SqlStatement[]>;
}
