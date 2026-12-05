// A planted erasure scenario shared by the erasure tests (D-089): a subject (the person to erase), an
// actor who only recorded things, and a bystander, with unique synthetic markers in every value the
// participants declare. Synthetic data only.
import { startTrace } from '@dar-alwaqar/shared';
import { erasureParticipants } from '../app.ts';
import { createErasureService, createPerson } from '../modules/people/index.ts';
import { createHmac } from '../platform/crypto/digest.ts';
import { randomToken } from '../platform/crypto/tokens.ts';
import type { Database } from '../platform/db/database.ts';
import type { ErasureParticipant } from '../platform/erasure/participant.ts';
import { createLogger } from '../platform/observability/logger.ts';
import { sharedDb } from './accounts-fixture.workerd.ts';
import { NO_DB_DEPS, testConfig } from './deps.ts';
import { ERASURE_FIXTURES } from './erasure-fixtures.workerd.ts';
import { plantAttendance, withTestHistory } from './erasure-scan.workerd.ts';

export const config = testConfig();
export const deps = { ...NO_DB_DEPS, db: sharedDb, config };
export const hmac = createHmac(config.authThrottleKey);

/** The real participants, as the app wires them. */
export const realParticipants = erasureParticipants(deps);
/** The real participants with the test-only history tables riding on `accounts`. */
export const withHistory: readonly ErasureParticipant[] = realParticipants.map((participant) =>
  participant.name === 'accounts' ? withTestHistory(participant) : participant,
);

export const marker = (label: string): string => `${label}-${randomToken()}`;

export interface Scenario {
  readonly subjectId: string;
  readonly actorId: string;
  readonly otherId: string;
  readonly subjectName: string;
  readonly loginCode: string;
  /** Every value that must be gone from every table after the erasure. */
  readonly values: readonly string[];
  readonly comments: {
    readonly subject: string;
    readonly subjectToo: string;
    readonly bystander: string;
  };
  /** The comment on a row the subject only recorded (about somebody else): it must survive. */
  readonly actorComment: string;
}

/** Plants a subject, an actor and a bystander, with markers everywhere. */
export async function plant(): Promise<Scenario> {
  const subjectName = marker('Subject Name');
  const subjectId = await createPerson(
    { db: sharedDb },
    { fullName: subjectName, gender: 'female' },
  );
  const actorId = await createPerson(
    { db: sharedDb },
    { fullName: marker('Actor Name'), gender: 'male' },
  );
  const otherId = await createPerson(
    { db: sharedDb },
    { fullName: marker('Other Name'), gender: 'male' },
  );
  const values: string[] = [subjectName];
  for (const fixture of ERASURE_FIXTURES) {
    values.push(...(await fixture.plant({ db: sharedDb, subjectId, actorId, hmac })));
  }
  const comments = {
    subject: marker('comment-subject'),
    subjectToo: marker('comment-subject-too'),
    bystander: marker('comment-bystander'),
  };
  const actorComment = marker('comment-actor');
  // The subject is the student, recorded by the actor.
  await plantAttendance(sharedDb, subjectId, actorId, comments.subject);
  await plantAttendance(sharedDb, subjectId, null, comments.subjectToo);
  // The subject only recorded this one: it is about somebody else and must survive untouched.
  await plantAttendance(sharedDb, otherId, subjectId, actorComment);
  // Somebody else's history must not be touched either.
  await plantAttendance(sharedDb, otherId, actorId, comments.bystander);
  values.push(comments.subject, comments.subjectToo);
  const loginCode = values[1] ?? '';
  return { subjectId, actorId, otherId, subjectName, loginCode, values, comments, actorComment };
}

/** An erasure service, the log lines it writes, and a runner that supplies the scope. */
export function erasureService(
  participants: readonly ErasureParticipant[],
  db: Database = sharedDb,
) {
  const lines: string[] = [];
  const logger = createLogger({ minLevel: 'debug', sink: (_level, line) => lines.push(line) });
  const scope = { trace: startTrace('maintenance', 'f'.repeat(32)), logger };
  const erase = createErasureService({ db }, participants);
  return {
    lines,
    run: (request: Parameters<typeof erase.erasePerson>[1], now?: number): Promise<void> =>
      erase.erasePerson(scope, request, now),
  };
}
