// The erasure module's public entry point (D-062, D-107): the ledger of erasures outside the database,
// and the account holder's requests. It uses `people` and `accounts`; neither knows it. It has no routes.
export { createLedgerJob } from './service/ledger-job.ts';
export { createErasureRequestsErasure } from './service/participant.ts';
export { createErasureRequestsJob } from './service/requests-job.ts';
