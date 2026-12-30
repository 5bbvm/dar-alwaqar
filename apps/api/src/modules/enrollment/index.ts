// The enrollment module's public entry point (D-062): creating a student, linking parents (T1.3a, T1.3b)
// and the student's section (T1.4). It is above every module it writes through.

export type { Enrollment } from './model.ts';
export { enrollmentModule } from './routes.ts';
export {
  createEnrollmentsErasure,
  createSectionUse,
  enrollmentsFrom,
  enrollmentsOf,
} from './service/enrollments.ts';
export {
  createGuardianshipsErasure,
  createRoleUse,
  guardianLinks,
  type Link,
  unlinkAgain,
} from './service/guardians.ts';
