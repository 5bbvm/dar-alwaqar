// The evaluation module's public entry point (D-062, T2.4): a student's daily evaluation and the next assignment. It
// is above attendance, which asks it before an evaluated student is marked absent.
export { evaluationModule } from './routes.ts';
export { createEvaluationErasure } from './service/erasure.ts';
export { createEvaluationUse } from './service/evaluate.ts';
export { evaluationsFor, type GivenEvaluation, nextAssignment } from './service/family.ts';
export { createResealJob } from './service/reseal-job.ts';
