// The attendance module's public entry point (D-062, T2.2): a teacher's sessions, and who was there. It is above
// the calendar and enrollment, which it reads, and below the directory.
export { attendanceModule } from './routes.ts';
export { absencesIn } from './service/read.ts';
export { createAttendanceErasure, createAttendanceUse } from './service/use.ts';
