// Building audit entries (D-087, D-088). `auditEntry` returns a statement and runs nothing: the
// caller adds it to the batch that makes the change, so the entry and the change commit together or
// not at all. An entry whose action is not registered, or whose details do not match the action's
// strict schema, is a programming error and throws before anything is written.
import type { z } from '@hono/zod-openapi';
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import {
  ALERT_KINDS,
  type AlertKind,
  AUDIT_ACTIONS,
  type AuditEntryInput,
  COMPONENT_IDS,
  FAILURE_PATTERN_DEDUP_MS,
  ID_PATTERN,
  NAME_PATTERN,
  NOTICE_ACTIONS,
  NOTICE_PAGE_SIZE,
  type NoticePageSchema,
  NoticeSchema,
  type NoticesSeenSchema,
  SYSTEM_NOTICE_DEDUP_MS,
  UnreadableNoticeSchema,
} from '../model/actions.ts';
import {
  type AuditStatement,
  createNoticeRepository,
  eraseNoticeMark,
  findOpenSetups,
  initNoticeMark,
  insertAuditRow,
  type NoticeRepository,
  noEntrySince,
  adminSetupOpen as setupOpenFor,
} from '../repository.ts';

export type { AuditStatement } from '../repository.ts';

export interface AuditOptions {
  /**
   * Write the entry only while this condition holds: a deterministic predicate the caller's own
   * repository builds (for example "the new session row exists"). Services pass it through.
   */
  readonly onlyIf?: AuditStatement;
  /**
   * A scalar subselect that yields the subject's ID, replacing the plain ID. When it yields NULL the
   * NOT NULL constraint aborts the whole batch (erasure, R1). The people repository builds it.
   */
  readonly subject?: AuditStatement;
}

/** Validates the entry and returns the INSERT that records it. Never runs anything. */
export function auditEntry(
  scope: Pick<RequestScope, 'trace'>,
  entry: AuditEntryInput,
  options: AuditOptions = {},
): AuditStatement {
  const registered = AUDIT_ACTIONS[entry.action as keyof typeof AUDIT_ACTIONS] as
    | (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS]
    | undefined;
  if (registered === undefined) {
    throw new Error(`The audit action ${String(entry.action)} is not registered.`);
  }
  // The ID columns carry no CHECK of their own format (subject_id) or are filled from the request, so
  // the format is enforced here: an ID column is the one place free text could otherwise slip in.
  const ids: [string, string | null][] = [
    ['actorId', entry.actorId],
    ['requestId', scope.trace.requestId],
    ...(options.subject === undefined ? [['subjectId', entry.subjectId] as [string, string]] : []),
  ];
  for (const [field, value] of ids) {
    if (value !== null && !ID_PATTERN.test(value)) {
      throw new Error(`The audit ${field} is not a 128-bit lowercase hex ID.`);
    }
  }
  const parsed = registered.details.safeParse(entry.details);
  if (!parsed.success) {
    throw new Error(
      `The details of ${entry.action} do not match its schema: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'} (${issue.code})`)
        .join(', ')}`,
    );
  }
  return insertAuditRow(
    {
      occurredAt: entry.occurredAt,
      actorId: entry.actorId,
      action: entry.action,
      subjectType: registered.subjectType,
      subjectId: options.subject ?? entry.subjectId,
      requestId: scope.trace.requestId,
      details: JSON.stringify(parsed.data),
    },
    options.onlyIf,
  );
}

/**
 * The condition for a failure-pattern entry (`account.failure_pattern` by default, or the MFA one): no
 * entry of that action for this person in the last 24 hours. It is a condition and not a read, so the
 * check and the write are one statement.
 */
export function noRecentFailurePattern(
  personId: string,
  now: number,
  action: 'account.failure_pattern' | 'mfa.failure_pattern' = 'account.failure_pattern',
): AuditStatement {
  return noEntrySince(action, personId, now - FAILURE_PATTERN_DEDUP_MS);
}

/** A condition: this person was added as an admin and has not finished enrolling since (T1.3c). */
export const adminSetupOpen = (personId: string): AuditStatement => setupOpenFor(personId);

/** Which of these people that condition holds for. */
export const adminsWithOpenSetup = async (
  deps: Pick<AppDeps, 'db'>,
  personIds: readonly string[],
): Promise<ReadonlySet<string>> =>
  new Set((await findOpenSetups(deps.db, personIds)).map(({ personId }) => personId));

/** What a system notice says: the error burst, or one failure that matters at once (D-109). */
export type SystemNotice =
  | {
      readonly action: 'service.errors';
      readonly details: { errors: number; appErrors: number; windowMinutes: number };
    }
  | { readonly action: 'service.alert'; readonly kind: AlertKind };

/**
 * The entry for a system notice, by the system (actor null), about its component, written only if
 * there was none of the same action about that component in the last 24 hours. The condition is part
 * of the statement, so two runs at once cannot both write one.
 */
export function systemNotice(
  scope: Pick<RequestScope, 'trace'>,
  notice: SystemNotice,
  now: number,
): AuditStatement {
  const entry: AuditEntryInput =
    notice.action === 'service.errors'
      ? {
          action: 'service.errors',
          actorId: null,
          subjectId: COMPONENT_IDS.server,
          occurredAt: now,
          details: notice.details,
        }
      : {
          action: 'service.alert',
          actorId: null,
          subjectId: COMPONENT_IDS[ALERT_KINDS[notice.kind]],
          occurredAt: now,
          details: { kind: notice.kind },
        };
  return auditEntry(scope, entry, {
    onlyIf: noEntrySince(entry.action, entry.subjectId, now - SYSTEM_NOTICE_DEDUP_MS),
  });
}

/**
 * The notice mark an admin's MFA activation creates, for the activation batch (design §3.8). Written
 * only while `onlyIf` holds (the activation happened).
 */
export function noticeMarkAtActivation(
  personId: string,
  now: number,
  onlyIf: AuditStatement,
): AuditStatement {
  return initNoticeMark(personId, now, onlyIf);
}

export function createNotices(deps: Pick<AppDeps, 'db'>): NoticeRepository {
  return createNoticeRepository(deps.db, NOTICE_ACTIONS);
}

/**
 * The caller's unseen notices, oldest first, at most one page. Someone with no mark yet sees every
 * notice: hiding them would be the worse failure. Reads only.
 */
export async function listNotices(
  notices: NoticeRepository,
  scope: Pick<RequestScope, 'logger'>,
  personId: string,
): Promise<z.infer<typeof NoticePageSchema>> {
  const seen = (await notices.mark(personId)) ?? 0;
  const rows = await notices.after(seen, NOTICE_PAGE_SIZE + 1);
  return {
    notices: rows.slice(0, NOTICE_PAGE_SIZE).map((row) => {
      // The column's CHECK keeps the text valid JSON; only its shape can drift from the schema.
      const parsed = NoticeSchema.safeParse({
        ...row,
        details: JSON.parse(row.details) as unknown,
      });
      if (parsed.success) return parsed.data;
      // Never hidden, and never a failure of the whole page: the notice keeps its IDs, without details.
      scope.logger.warn({ event: 'audit.notice_unreadable', auditId: row.id });
      return UnreadableNoticeSchema.parse({ ...row, details: null });
    }),
    more: rows.length > NOTICE_PAGE_SIZE,
  };
}

/**
 * Moves the caller's mark towards `upToId`, clamped so that no notice is passed before it could be
 * served (plan B5). With nothing unseen, nothing is written. Answers where the mark now stands.
 */
export async function markNoticesSeen(
  notices: NoticeRepository,
  personId: string,
  upToId: number,
  now: number,
): Promise<z.infer<typeof NoticesSeenSchema>> {
  const seen = (await notices.mark(personId)) ?? 0;
  const target = await notices.clampedTarget(seen, upToId, NOTICE_PAGE_SIZE);
  if (target === null || target <= seen) return { seenUpTo: seen };
  await notices.advance(personId, target, now);
  return { seenUpTo: (await notices.mark(personId)) ?? target };
}

/**
 * The audit module's erasure participant (D-089): the log holds IDs only (D-070), so nothing there is
 * erased; its two columns are declared as `reference`, so the coverage check knows they were seen.
 * The person's notice mark (T0.5b) is deleted.
 */
export function createAuditErasure(): ErasureParticipant {
  const erase = (personId: string) => Promise.resolve([eraseNoticeMark(personId)]);
  return {
    name: 'audit',
    columns: [
      { table: 'audit_log', column: 'actor_id', kind: 'reference' },
      { table: 'audit_log', column: 'subject_id', kind: 'reference' },
      { table: 'audit_notice_marks', column: 'person_id', kind: 'subject' },
    ],
    anonymise: erase,
    hardDelete: erase,
  };
}

/**
 * The participant names as the erasure entries record them. A name outside NAME_PATTERN throws at
 * wiring time: it is a programming error, and it could otherwise carry free text into the log.
 */
export function erasureParticipantNames(names: readonly string[]): string[] {
  return names.map((name) => {
    if (!NAME_PATTERN.test(name)) {
      throw new Error(
        `The erasure participant name ${JSON.stringify(name)} is not a machine name.`,
      );
    }
    return name;
  });
}
