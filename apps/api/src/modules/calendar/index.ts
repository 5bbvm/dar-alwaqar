// The calendar module's public entry point (D-062, T2.1): the closures and the class sessions. It is above the
// sections, whose schedules it reads.

export {
  type ClassSession,
  isOpenAt,
  type SessionKey,
  type SessionWindow,
  WINDOW_DAYS_BACK,
  windowOf,
} from './model.ts';
export { calendarModule } from './routes.ts';
export {
  findSession,
  type SessionInSection,
  sessionsById,
  stillToSubmit,
  submitSession,
} from './service/attendance-port.ts';
export { nextSession, readDayAtCenter, readDaysAtCenter, readSectionUntil } from './service/day.ts';
export { createScheduleEffect } from './service/schedule-effect.ts';
