// The sections module's public entry point (D-062, T1.2): the sections, their schedules and teachers. It is
// below enrollment, which puts students in them (T1.4), and below the directory, which reads them.
export { createSectionsModule } from './routes.ts';
export type { SectionUse } from './service/change.ts';
export {
  activeSection,
  findSection,
  listSections,
  type SectionView,
  sectionNames,
} from './service/read.ts';
export {
  createSectionTeachersErasure,
  removeTeacherAgain,
  teachesNothing,
} from './service/teachers.ts';
