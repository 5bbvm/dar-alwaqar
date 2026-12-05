// The people module's public entry point (D-062). It has no routes yet.
export type { ErasureMode, Gender, NewPerson, PersonStatus, PersonSummary } from './model.ts';
export { ERASURE_MODES, GENDERS } from './model.ts';
export { createPerson, getPersonSummary } from './service/create.ts';
export {
  createErasureService,
  type ErasureRefusal,
  ErasureRefusedError,
  type ErasureRequest,
} from './service/erasure.ts';
