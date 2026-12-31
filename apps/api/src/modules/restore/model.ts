// Taking access away again after a restore (T2.0b, D-131). A restore brings back every link, role and
// password that was taken away since. Each row is one change the audit log recorded and the restore undid.
import { z } from 'zod';

/** In the order they are carried out: a role goes after what needs it, a password after the roles. */
export const ACCESS_ACTIONS = [
  'unlink_guardian',
  'remove_teacher',
  'revoke_role',
  'disable_account',
  'refuse_password',
] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];

/** The roles the app can take away: nobody stops being a student. */
export const TAKEN_ROLES = ['admin', 'teacher', 'parent'] as const;

export const ACCESS_STATES = [
  'pending',
  // Finished.
  'done',
  /** Nothing to take away: the restored copy does not hold it, or an earlier run took it. */
  'unchanged',
  /** Kept, because no other active admin would remain. */
  'last_admin',
  /** The role stays, because the person still has a child or a section. */
  'in_use',
  /** An active admin's replaced password: it opens nothing until they enrol again, so they must change it. */
  'admin_password',
  // Refused.
  'malformed',
  'service_open',
  'expired',
] as const;
export type AccessState = (typeof ACCESS_STATES)[number];
export type FinishedState = Exclude<AccessState, 'pending'>;

export const DAY_MS = 86_400_000;
/** A list the Worker did not finish within this long is given up: a restore can bring an old one back. */
export const REQUEST_VALID_MS = 60 * 60_000;
/** Changes in one run; the next run goes on. */
export const CHANGES_PER_RUN = 100;

const common = { id: z.string(), personId: z.string() };

/** One change. Anything else in the table is refused as malformed. */
export const AccessRequestSchema = z.discriminatedUnion('action', [
  z.object({ ...common, action: z.literal('unlink_guardian'), otherId: z.string() }),
  z.object({ ...common, action: z.literal('remove_teacher'), otherId: z.string() }),
  z.object({ ...common, action: z.literal('revoke_role'), role: z.enum(TAKEN_ROLES) }),
  z.object({ ...common, action: z.literal('disable_account') }),
  z.object({ ...common, action: z.literal('refuse_password') }),
]);
export type AccessRequest = z.infer<typeof AccessRequestSchema>;

/** A row as stored, before it is known to be a change this version understands. */
export const StoredRequestSchema = z.object({
  id: z.string(),
  action: z.string(),
  personId: z.string(),
  otherId: z.string().nullable(),
  role: z.string().nullable(),
});
export type StoredRequest = z.infer<typeof StoredRequestSchema>;
