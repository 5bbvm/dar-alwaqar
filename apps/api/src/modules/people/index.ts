// The people module's public entry point (D-062). It has no routes.
export type {
  EditablePerson,
  ErasureMode,
  Gender,
  NewPerson,
  PersonName,
  PersonStatus,
  PersonSummary,
  Tombstone,
} from './model.ts';
export {
  ERASURE_MODES,
  FULL_NAME_MAX_LENGTH,
  GENDERS,
  NewPersonSchema,
  PAGE_SIZE,
} from './model.ts';
export {
  createPerson,
  findEditablePerson,
  getNamesAndGenders,
  getPersonNames,
  getPersonSummary,
  preparePerson,
  preparePersonUpdate,
} from './service/create.ts';
export {
  createErasureService,
  type ErasureRefusal,
  ErasureRefusedError,
  type ErasureRequest,
  type ErasureService,
  isErasureAbort,
} from './service/erasure.ts';
export { findSameName, listPeople, studentIds } from './service/search.ts';
export {
  activeAmong,
  activeStudent,
  createStudentsErasure,
  prepareStudent,
} from './service/students.ts';
export { getPersonStatuses, listTombstones } from './service/tombstones.ts';
