// The mfa module's public entry point (D-062, T0.5b): the second-factor gate accounts' login uses, the
// `PendingResolver` the composition root wires into the platform's pending middleware, and its
// erasure participant (D-089). The verify and enrol routes arrive with T0.5b phase 3.
export { createMfaErasure } from './service/erasure.ts';
export { createSecondFactorGate } from './service/gate.ts';
export { createPendingResolver } from './service/pending.ts';
