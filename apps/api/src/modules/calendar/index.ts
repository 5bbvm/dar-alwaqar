// The calendar module's public entry point (D-062, T2.1): the closures and the class sessions. It is above the
// sections, whose schedules it reads.
export { calendarModule } from './routes.ts';
export { readDayAtCenter } from './service/day.ts';
export { createScheduleEffect } from './service/schedule-effect.ts';
