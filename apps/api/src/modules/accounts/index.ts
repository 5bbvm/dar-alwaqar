// The accounts module's public entry point (D-062): its routes, the `SessionResolver` the
// composition root wires into the platform's session middleware (D-080), its erasure participant
// (D-089), the second-factor port the mfa module implements, and the statements the mfa module's
// batches need from accounts: the session a completed factor opens and the end of every session
// (T0.5b). Accounts still writes every one of its rows.

export { createAccountsModule } from './routes.ts';
export { activeAdminRemains, listActiveAdminIds } from './service/admin-remains.ts';
export { createAccountsCleanup } from './service/cleanup.ts';
export type { AccountsOptions, RoleUse } from './service/context.ts';
export { createAccountsErasure } from './service/erasure.ts';
export { accountsWithRole, accountView, rolesOf } from './service/listing.ts';
export type {
  BatchStatement,
  SecondFactor,
  SecondFactorBeginInput,
  SecondFactorGate,
  SecondFactorStart,
} from './service/second-factor.ts';
export {
  accountsAbleTo,
  activeAdminPeerSubject,
  activeWithRole,
  createSessionResolver,
  endAllSessionsStatement,
  findSignInAccount,
  type IssuedSession,
  liveAdmin,
  liveAs,
  prepareSecondFactorSession,
  type SecondFactorSession,
  type SignInAccount,
} from './service/sessions.ts';
export { disableAgain, refusePasswordAgain, revokeRoleAgain } from './service/take-away.ts';
