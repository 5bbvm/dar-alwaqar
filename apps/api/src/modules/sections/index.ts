// The sections module's public entry point (D-062, T1.2): the sections, their schedules and teachers. It is
// below enrollment, which puts students in them (T1.4), and below the directory, which reads them.
export type { VoidedSession } from './model.ts';
export { createSectionsModule } from './routes.ts';
export type { ScheduleEffect, SectionUse } from './service/change.ts';
export {
  activeSection,
  findSection,
  listSections,
  type SectionView,
  sectionAtVersion,
  sectionNames,
  sectionSchedule,
  sectionsSince,
  sectionsTaughtBy,
  teachesSection,
  touchSection,
} from './service/read.ts';
export {
  createSectionTeachersErasure,
  removeTeacherAgain,
  teachesNothing,
} from './service/teachers.ts';
