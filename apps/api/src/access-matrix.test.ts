// Runs every access-case table through the one runner (D-086). It is the only place that creates
// matrix tests: the route inventory requires a table for each served route.
import { describe } from 'vitest';
import { accessMatrix } from './testing/access-matrix.workerd.ts';
import { ALL_ACCESS_CASES } from './testing/access-registry.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from './testing/accounts-fixture.workerd.ts';
import { recordingDatabase } from './testing/harness.ts';
import { testModule } from './testing/test-modules.ts';

const recorder = recordingDatabase(sharedDb);
const fixture = createFixture(TEST_ACCOUNTS, [testModule], { appDb: recorder.db });

describe('the access matrix', () => {
  for (const table of ALL_ACCESS_CASES) accessMatrix({ fixture, recorder }, table);
});
