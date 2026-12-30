// The sections module's public entry point (D-062, T1.2): the sections, their schedules and teachers. It is
// below enrollment, which will put students in them (T1.4), and below the directory, which reads them.
export { sectionsModule } from './routes.ts';
export { findSection, listSections, type SectionView } from './service/read.ts';
export { createSectionTeachersErasure, teachesNothing } from './service/teachers.ts';
