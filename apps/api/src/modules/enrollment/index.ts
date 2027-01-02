// The enrollment module's public entry point (D-062): creating a student, linking parents (T1.3a, T1.3b)
// and the student's section (T1.4). It is above every module it writes through.

export type { DatedStay, Enrollment } from './model.ts';
export { createEnrollmentModule } from './routes.ts';
export {
  type AttendanceUse,
  createEnrollmentsErasure,
  createSectionUse,
  enrolledOn,
  enrollmentsFrom,
  enrollmentsOf,
  staysIn,
  staysSince,
  studentsOn,
} from './service/enrollments.ts';
export {
  childrenOf,
  createGuardianshipsErasure,
  createRoleUse,
  currentLinks,
  guardianLinks,
  isChildOf,
  type Link,
  unlinkAgain,
} from './service/guardians.ts';
