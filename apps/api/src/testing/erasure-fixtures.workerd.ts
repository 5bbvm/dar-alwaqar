// Every erasure fixture in one list (D-089). The coverage test fails if a registered participant has
// no fixture here, or a fixture here names no participant.
import { accountsErasureFixture } from '../modules/accounts/erasure.fixture.workerd.ts';
import { attendanceErasureFixture } from '../modules/attendance/erasure.fixture.workerd.ts';
import { auditErasureFixture } from '../modules/audit/erasure.fixture.workerd.ts';
import {
  enrollmentsErasureFixture,
  guardianshipsErasureFixture,
} from '../modules/enrollment/erasure.fixture.workerd.ts';
import { erasureRequestsFixture } from '../modules/erasure/erasure.fixture.workerd.ts';
import { evaluationErasureFixture } from '../modules/evaluation/erasure.fixture.workerd.ts';
import { mfaErasureFixture } from '../modules/mfa/erasure.fixture.workerd.ts';
import { notificationsErasureFixture } from '../modules/notifications/erasure.fixture.workerd.ts';
import { studentsErasureFixture } from '../modules/people/erasure.fixture.workerd.ts';
import { pushErasureFixture } from '../modules/push/erasure.fixture.workerd.ts';
import { accessRequestsFixture } from '../modules/restore/erasure.fixture.workerd.ts';
import { sectionTeachersErasureFixture } from '../modules/sections/erasure.fixture.workerd.ts';
import type { ErasureFixture } from './erasure-fixture.ts';

export const ERASURE_FIXTURES: readonly ErasureFixture[] = [
  accountsErasureFixture,
  auditErasureFixture,
  mfaErasureFixture,
  erasureRequestsFixture,
  accessRequestsFixture,
  studentsErasureFixture,
  // After the students: links and enrolments need the student's row.
  guardianshipsErasureFixture,
  enrollmentsErasureFixture,
  attendanceErasureFixture,
  evaluationErasureFixture,
  // After the links: it needs one of them.
  notificationsErasureFixture,
  pushErasureFixture,
  sectionTeachersErasureFixture,
];
