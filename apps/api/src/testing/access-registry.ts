// Every access-case table in one list (D-086): each module's `access.cases.ts`, plus the reference
// endpoint's, which lives in the test module. The route inventory requires a table for every route
// the app serves, and `access-matrix.test.ts` runs exactly these tables, so nothing else can create
// matrix tests.
import { accountsAccessCases } from '../modules/accounts/access.cases.ts';
import { attendanceAccessCases } from '../modules/attendance/access.cases.ts';
import { auditAccessCases } from '../modules/audit/access.cases.ts';
import { backupAccessCases } from '../modules/backup/access.cases.ts';
import { calendarAccessCases } from '../modules/calendar/access.cases.ts';
import { directoryAccessCases } from '../modules/directory/access.cases.ts';
import { enrollmentAccessCases } from '../modules/enrollment/access.cases.ts';
import { evaluationAccessCases } from '../modules/evaluation/access.cases.ts';
import { familyAccessCases } from '../modules/family/access.cases.ts';
import { healthAccessCases } from '../modules/health/access.cases.ts';
import { mfaAccessCases } from '../modules/mfa/access.cases.ts';
import { notificationsAccessCases } from '../modules/notifications/access.cases.ts';
import { observabilityAccessCases } from '../modules/observability/access.cases.ts';
import { pushAccessCases } from '../modules/push/access.cases.ts';
import { sectionsAccessCases } from '../modules/sections/access.cases.ts';
import { settingsAccessCases } from '../modules/settings/access.cases.ts';
import type { RouteAccessCases } from './access-matrix.ts';

/** The reference endpoint of the matrix: teacher and student, policy `test-records.self`. */
export const testRecordAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/test/records/{ownerId}',
    cases: (['teacher', 'student'] as const).flatMap((role) => [
      {
        kind: 'own' as const,
        role,
        request: { path: '/api/test/records/{self}' },
        status: 200,
      },
      { kind: 'foreign' as const, role, request: { path: '/api/test/records/{other}' } },
    ]),
  },
];

/** The test second-factor route (T0.5b): a live verify step gets through. */
export const testPendingAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/test/pending/verify',
    cases: [{ kind: 'pending', purpose: 'verify', status: 200 }],
  },
];

/** The tables of the routes the production app serves. */
export const PRODUCTION_ACCESS_CASES: readonly RouteAccessCases[] = [
  ...healthAccessCases,
  ...accountsAccessCases,
  ...mfaAccessCases,
  ...auditAccessCases,
  ...backupAccessCases,
  ...observabilityAccessCases,
  ...settingsAccessCases,
  ...sectionsAccessCases,
  ...calendarAccessCases,
  ...enrollmentAccessCases,
  ...attendanceAccessCases,
  ...evaluationAccessCases,
  ...familyAccessCases,
  ...notificationsAccessCases,
  ...pushAccessCases,
  ...directoryAccessCases,
];

export const ALL_ACCESS_CASES: readonly RouteAccessCases[] = [
  ...PRODUCTION_ACCESS_CASES,
  ...testRecordAccessCases,
  ...testPendingAccessCases,
];
