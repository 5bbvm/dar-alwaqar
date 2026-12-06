// The accounts module's public entry point (D-062): its routes, the `SessionResolver` the
// composition root wires into the platform's session middleware (D-080), its erasure participant
// (D-089), and the second-factor port the mfa module implements (T0.5b).
export { createAccountsModule } from './routes.ts';
export type { AccountsOptions } from './service/context.ts';
export { createAccountsErasure } from './service/erasure.ts';
export { createRoleStatements } from './service/roles.ts';
export type {
  BatchStatement,
  SecondFactor,
  SecondFactorBeginInput,
  SecondFactorGate,
  SecondFactorStart,
} from './service/second-factor.ts';
export {
  createSessionResolver,
  findSignInAccount,
  type SignInAccount,
} from './service/sessions.ts';
