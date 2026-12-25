// Erasing a person (D-070, D-089). `people` runs every module's participant in ONE batch with its own
// guarded UPDATE and the audit entry, so an erasure is complete or it never happened, and it is
// audited in the same commit. People never imports another module: the participants arrive through
// the platform's port, wired by the composition root.
//
// Only `active -> anonymised` and `active -> deleted` are implemented. Everything else is refused,
// fail closed, with no audit row: what a repeat, or deleting an anonymised person, should do is a
// question for the maintainer (ROADMAP).
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { auditEntry, erasureParticipantNames } from '../../audit/index.ts';
import type { ErasureMode } from '../model.ts';
import { createPeopleRepository, type ErasureCondition, isSubjectAbort } from '../repository.ts';

export type ErasureRefusal = 'unknown_person' | 'transition_not_allowed';

/** The erasure was refused before anything was written. Carries a reason, never a name. */
export class ErasureRefusedError extends Error {
  readonly reason: ErasureRefusal;
  constructor(reason: ErasureRefusal) {
    super(`The erasure was refused: ${reason}`);
    this.name = 'ErasureRefusedError';
    this.reason = reason;
  }
}

export interface ErasureRequest {
  readonly personId: string;
  readonly mode: ErasureMode;
  /** The person who asked for it (from the principal, never from a request body); null for maintenance. */
  readonly actorId: string | null;
  /**
   * A condition the erasure's batch must still meet after its deletions (D-107: an active admin
   * remains). When it does not hold, everything is rolled back; see `isErasureAbort`.
   */
  readonly onlyIf?: ErasureCondition;
}

/** Whether an erasure was rolled back: the person was no longer active, or `onlyIf` did not hold. */
export const isErasureAbort = (error: unknown): boolean => isSubjectAbort(error);

const TARGET = { anonymise: 'anonymised', hard_delete: 'deleted' } as const;

export function createErasureService(
  deps: Pick<AppDeps, 'db'>,
  participants: readonly ErasureParticipant[],
) {
  const names = participants.map((participant) => participant.name);
  if (new Set(names).size !== names.length) {
    throw new Error('Two erasure participants have the same name.');
  }
  const repo = createPeopleRepository(deps.db);
  // Validated once, at construction: an unregistered name is a wiring bug, not a runtime surprise.
  const recordedNames = erasureParticipantNames(names);

  return {
    async erasePerson(
      scope: Pick<RequestScope, 'trace' | 'logger'>,
      request: ErasureRequest,
      now: number = Date.now(),
    ): Promise<void> {
      const person = await repo.findSummary(request.personId);
      if (person === null) throw new ErasureRefusedError('unknown_person');
      // The two transitions the contract states. Anything else, including a person who is already
      // anonymised or deleted, waits for the maintainer's decision.
      if (person.status !== 'active') throw new ErasureRefusedError('transition_not_allowed');

      const target = TARGET[request.mode];
      const groups = [];
      for (const participant of participants) {
        groups.push(
          await (request.mode === 'anonymise'
            ? participant.anonymise(request.personId)
            : participant.hardDelete(request.personId)),
        );
      }
      const statements = [
        ...groups.flat(),
        // Before the audit entry: if this changes nothing, the entry's subject is NULL and aborts all.
        repo.markErased(request.personId, 'active', target, now),
        auditEntry(
          scope,
          {
            action: request.mode === 'anonymise' ? 'person.anonymised' : 'person.deleted',
            actorId: request.actorId,
            subjectId: request.personId,
            occurredAt: now,
            details: { participants: recordedNames },
          },
          { subject: repo.erasedPersonId(request.personId, target, now, request.onlyIf) },
        ),
      ];
      await repo.commit(statements);
      scope.logger.info({
        event: 'person.erased',
        personId: request.personId,
        mode: request.mode,
        statements: statements.length,
      });
    },
  };
}

export type ErasureService = ReturnType<typeof createErasureService>;
