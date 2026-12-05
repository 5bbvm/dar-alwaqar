// The shape of an erasure fixture (D-089): one per registered erasure participant, kept next to its
// module as `<module>/erasure.fixture.workerd.ts`. The coverage test fails if a participant has no
// fixture, so a new module cannot join the erasure without proving its rows are erased.
import type { Database } from '../platform/db/database.ts';

export interface PlantContext {
  readonly db: Database;
  /** The person who will be erased: the data subject of the rows the fixture plants. */
  readonly subjectId: string;
  /** A person who only recorded things (a teacher, an examiner): the rows naming them are kept. */
  readonly actorId: string;
  /** HMAC of a login code under the throttle key, as the accounts module computes it. */
  readonly hmac: (loginCode: string) => Promise<string>;
}

export interface ErasureFixture {
  /** The `name` of the participant this fixture covers. */
  readonly participant: string;
  /**
   * Plants the person as data subject and, where the participant has actor columns, as actor, with a
   * unique synthetic marker in every declared free-text column. Returns every value that must be
   * absent from every table after the erasure.
   */
  plant(context: PlantContext): Promise<readonly string[]>;
}
