// The attendance module's public entry point (D-062, T2.2): a teacher's sessions, and who was there. It is above
// the calendar and enrollment, which it reads, and below the evaluation and the directory.
export { createAttendanceModule } from './routes.ts';
export { asAdmin, asTeacher } from './service/actor.ts';
export {
  attended,
  type EvaluationUse,
  type MarkedStudent,
  markedStudent,
} from './service/evaluation-port.ts';
export { type HeldSession, historyOf, type Place } from './service/history.ts';
export { absencesIn } from './service/read.ts';
export { createAttendanceErasure, createAttendanceUse } from './service/use.ts';
