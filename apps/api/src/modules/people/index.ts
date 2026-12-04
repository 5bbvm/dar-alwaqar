// The people module's public entry point (D-062). It has no routes yet.
export type { Gender, NewPerson, PersonStatus, PersonSummary } from './model.ts';
export { GENDERS } from './model.ts';
export { createPerson, getPersonSummary } from './service.ts';
