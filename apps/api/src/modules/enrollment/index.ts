// The enrollment module's public entry point (D-062): creating a student and linking parents (T1.3a, T1.3b).
// It is above every module it writes through; T1.4 adds the section to the same request.
export {
  createGuardianshipsErasure,
  createRoleUse,
  guardianLinks,
} from './guardians.ts';
export type { Link } from './repository.ts';
export { enrollmentModule } from './routes.ts';
