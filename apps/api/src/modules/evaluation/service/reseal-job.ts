// Moves the texts an older key sealed to the current one (D-136): a few at a time, after a key was added to the
// ring. With nothing to move, a run reads no row. An old key may leave the ring only once nothing waits.
import { open, seal } from '../../../platform/crypto/keyring.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import { type BatchStatement, createEvaluationRepository } from '../repository.ts';
import { assignmentPlace, type Deps, notePlace, notesRing } from './texts.ts';

/** Of each table in one run: up to 1,200 texts an hour, and little of the CPU time that all jobs of the run share. */
export const RESEAL_ROWS = 50;

export function createResealJob(deps: Deps, rows: number = RESEAL_ROWS): ScheduledJob {
  return {
    name: 'evaluation.reseal',
    schedule: EVERY_FIVE_MINUTES,
    // After a restore nothing may change before the erasures are repeated.
    runsWhenClosed: false,
    async run({ logger }) {
      const repo = createEvaluationRepository(deps.db);
      const ring = notesRing(deps);
      const old = await repo.sealedByOthers(ring.current.id);
      if (old.length === 0) return;
      let [moved, waiting, unreadable] = [0, 0, 0];
      for (const { keyId, texts } of old) {
        if (!ring.entries.has(keyId)) {
          logger.error({ event: 'notes.unreadable', reason: 'key_unknown', keyId });
          unreadable += texts;
          continue;
        }
        const [notes, assignments] = await Promise.all([
          repo.notesSealedBy(keyId, rows),
          repo.assignmentsSealedBy(keyId, rows),
        ]);
        const places = [
          ...notes.map((row) => ({
            row,
            place: notePlace(row.sessionId, row.studentId),
            move: (next: Parameters<typeof repo.moveNote>[1]) => repo.moveNote(row, next),
          })),
          ...assignments.map((row) => ({
            row,
            place: assignmentPlace(row.studentId, row.id),
            move: (next: Parameters<typeof repo.moveNote>[1]) => repo.moveAssignment(row, next),
          })),
        ];
        const statements: BatchStatement[] = [];
        let altered = 0;
        for (const { row, place, move } of places) {
          try {
            statements.push(move(await seal(ring, await open(ring, row, place), place)));
          } catch {
            // One altered row does not keep the others from moving.
            altered += 1;
          }
        }
        if (altered > 0) logger.error({ event: 'notes.unreadable', reason: 'altered', keyId });
        unreadable += altered;
        const done = await repo.move(statements);
        moved += done;
        waiting += texts - done;
      }
      logger[unreadable === 0 ? 'info' : 'error']({
        event: 'notes.resealed',
        moved,
        waiting,
        unreadable,
      });
    },
  };
}
