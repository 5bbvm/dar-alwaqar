// The people module's public entry point (D-062). It has no routes yet.
export type {
  ErasureMode,
  Gender,
  NewPerson,
  PersonName,
  PersonStatus,
  PersonSummary,
  Tombstone,
} from './model.ts';
export { ERASURE_MODES, GENDERS } from './model.ts';
export { createPerson, getPersonNames, getPersonSummary } from './service/create.ts';
export {
  createErasureService,
  type ErasureRefusal,
  ErasureRefusedError,
  type ErasureRequest,
  type ErasureService,
  isErasureAbort,
} from './service/erasure.ts';
export { getPersonStatuses, listTombstones } from './service/tombstones.ts';
