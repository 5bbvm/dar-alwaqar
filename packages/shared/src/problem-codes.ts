// Stable error codes of the API's problem+json responses (D-060). The web app maps each code to an
// Arabic message, so a code is never renamed or reused; new codes are added at the end.
export const PROBLEM_CODES = [
  'malformed_request',
  'validation_failed',
  'not_found',
  'payload_too_large',
  'unsupported_media_type',
  'internal_error',
  // Authentication (T0.5a, D-080).
  'unauthenticated',
  'forbidden',
  'invalid_credentials',
  'too_many_attempts',
  'password_change_required',
  'reauth_required',
  'cross_origin_request',
  'password_rejected',
  'service_busy',
  // Deprecated by T0.5b, never removed (a code is never reused).
  'admin_login_unavailable',
  // Admin MFA (T0.5b): an admin account with no MFA grant cannot start a second-factor step.
  'mfa_grant_required',
  // The service is closed, after a restore (T0.8d, D-107).
  'service_unavailable',
  // Someone else saved the same data first (T1.1): read it again, then decide.
  'stale_version',
  // A temporary password nobody used in time (T1.3a): the center issues a new one.
  'temporary_password_expired',
  // Managing accounts (T1.3a): a repeated request to create, and the role an account cannot lose.
  'already_exists',
  'last_role',
  // Parents (T1.3b): a role that is still needed, and someone who cannot be linked (any more).
  'role_in_use',
  'guardian_unavailable',
  // Sections (T1.2): a name in use, meetings of one section at one time, and someone who cannot teach.
  'name_taken',
  'schedule_overlap',
  'teacher_unavailable',
  // Enrolment (T1.4): a section nobody can join, days already taken, and a section that has students.
  'section_unavailable',
  'enrollment_overlap',
  'section_in_use',
  // The calendar (T2.1): days already closed, a session on a closed day, two sessions at one time, one that
  // has its attendance, and a cancellation that cannot be undone.
  'closure_overlap',
  'center_closed',
  'session_overlap',
  'session_submitted',
  'session_not_restorable',
  // Attendance (T2.2): outside its time or with nobody to mark, a class that changed since it was read, and an
  // enrolment that cannot end before a day the student was marked.
  'session_not_open',
  'roster_changed',
  'attendance_recorded',
  // Evaluation (T2.4): the student has one, which marking them absent would remove.
  'evaluation_exists',
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];

/** Why a new password was refused (the `issues[].code` of a `password_rejected` response). */
export const PASSWORD_ISSUE_CODES = [
  'too_short',
  'too_long',
  'common',
  'contains_context',
] as const;

export type PasswordIssueCode = (typeof PASSWORD_ISSUE_CODES)[number];
