// The accounts module's public entry point (D-062): its routes, the `SessionResolver` the
// composition root wires into the platform's session middleware (D-080), and its erasure participant
// (D-089).
export { accountsModule, createAccountsModule } from './routes.ts';
export type { AccountsOptions } from './service/context.ts';
export { createAccountsErasure } from './service/erasure.ts';
export { createRoleStatements } from './service/roles.ts';
export { createSessionResolver, type ResolverOptions } from './service/sessions.ts';
