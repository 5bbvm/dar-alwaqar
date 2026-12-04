// The accounts module's public entry point (D-062): its routes, and the `SessionResolver` the
// composition root wires into the platform's session middleware (D-080).
export { accountsModule, createAccountsModule } from './routes.ts';
export type { AccountsOptions } from './service/context.ts';
export { createSessionResolver, type ResolverOptions } from './service/sessions.ts';
