// The audit module's entry for the jobs Worker (T0.8e, D-109): the nightly digest of the log, and the
// notice of a night without a backup (T2.0, D-130).
export { createDigestJob } from './service/digest.ts';
export { systemNotice } from './service/notices.ts';
