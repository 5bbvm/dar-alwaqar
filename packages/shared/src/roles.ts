// The four roles (PRD, DOMAIN). A user may hold several; one is active in a session.
export const ROLES = ['admin', 'teacher', 'parent', 'student'] as const;

export type Role = (typeof ROLES)[number];
