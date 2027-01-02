// The inbox's contract (T3.1, D-139). A notice carries what it is about and nothing a teacher wrote: no grade, no
// note and no assignment.
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);

/** The status that was announced, the status a correction gave, or an evaluation. */
export const NOTICE_KINDS = [
  'present',
  'late',
  'absent',
  'excused',
  'corrected_present',
  'corrected_late',
  'corrected_absent',
  'corrected_excused',
  'evaluation',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** At most this many per page, and per "seen" request. */
export const INBOX_PAGE_SIZE = 30;

/** Where a page ended: the time and the ID of its last notice. Several notices can share a time. */
const CURSOR = /^(\d{1,15})-([0-9a-f]{32})$/;
export interface Cursor {
  readonly deliverAt: number;
  readonly id: string;
}
export const cursorOf = ({ deliverAt, id }: Cursor): string => `${deliverAt}-${id}`;
export function parseCursor(value: string | undefined): Cursor | null {
  const [, deliverAt, id] = CURSOR.exec(value ?? '') ?? [];
  return deliverAt === undefined || id === undefined ? null : { deliverAt: Number(deliverAt), id };
}

export const InboxQuerySchema = z.object({ before: z.string().regex(CURSOR).optional() });

const InboxNoticeSchema = z.object({
  noticeId: z.string(),
  kind: z.enum(NOTICE_KINDS),
  studentId: z.string(),
  studentName: z.string(),
  /** The words about a child agree with it in Arabic. */
  studentGender: z.enum(['male', 'female']),
  sectionName: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
  /** When it reached the inbox. */
  at: z.number().int(),
  seen: z.boolean(),
});

export const InboxSchema = z
  .object({
    /** The newest first. */
    notices: z.array(InboxNoticeSchema).max(INBOX_PAGE_SIZE),
    /** `before` for the next page; null on the last one. */
    next: z.string().nullable(),
    /** Something in the whole inbox was not seen yet. */
    unseen: z.boolean(),
  })
  .openapi('Inbox');
export type Inbox = z.infer<typeof InboxSchema>;

export const InboxSeenRequestSchema = z
  .strictObject({
    /** The ones that were shown. Whatever is not the caller's, or not due yet, is ignored. */
    noticeIds: z.array(IdSchema).min(1).max(INBOX_PAGE_SIZE),
  })
  .openapi('InboxSeenRequest');

export const InboxSeenSchema = z
  .object({
    /** Something in the whole inbox is still not seen. */
    unseen: z.boolean(),
  })
  .openapi('InboxSeen');
