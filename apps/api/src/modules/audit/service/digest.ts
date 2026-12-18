// The audit digest (T0.8e, D-109). The jobs Worker writes one digest a night into the backups bucket,
// whose objects are locked for 35 days, after verifying every digest of the current chain against the
// log as it stands. The API Worker reads the verdict half an hour later and tells every admin about a
// mismatch, or about a night without a digest (maintainer's answer 11).
//
// What it guards against: a rewrite of old audit rows through the database (a leaked D1 token, a wrong
// data fix), by someone who cannot write to the bucket. Writing a digest needs the Cloudflare account
// itself; against that, the backups kept off the platform and `audit:digest` are the check, because
// the locked digests and backups of earlier nights can be neither changed nor deleted.
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { DAILY, NIGHTLY_EXPORT } from '../../../platform/jobs/schedules.ts';
import type { ObjectReader, ObjectStore } from '../../../platform/storage/object-store.ts';
import {
  canonicalLine,
  chainText,
  DIGEST_PREFIX,
  type Digest,
  type DigestCheck,
  DigestSchema,
  digestKey,
  digestTime,
} from '../model/digest.ts';
import { type DigestRow, readAuditRowsAfter } from '../repository.ts';
import { systemNotice } from '../service.ts';

/** The largest digest object read: a valid one is about 300 bytes. */
const MAX_DIGEST_BYTES = 4_096;

/** The digest under `key`, or null when it is missing, too large or malformed. */
export async function readDigest(reader: ObjectReader, key: string): Promise<Digest | null> {
  const object = await reader.open(key);
  if (object === null) return null;
  if (object.size > MAX_DIGEST_BYTES) {
    await object.body.cancel();
    return null;
  }
  try {
    return DigestSchema.parse(JSON.parse(await new Response(object.body).text()));
  } catch {
    return null;
  }
}

async function hashRange(prev: string | null, rows: readonly DigestRow[]): Promise<string> {
  return sha256Hex(chainText(prev, rows.map(canonicalLine)));
}

/** The digests in key order, which is time order; null for an object that does not parse. */
async function readChain(reader: ObjectReader): Promise<(Digest | null)[]> {
  const keys = (await reader.list(DIGEST_PREFIX))
    .map(({ key }) => key)
    .filter((key) => digestTime(key) !== null)
    .sort();
  const digests: (Digest | null)[] = [];
  for (const key of keys) digests.push(await readDigest(reader, key));
  return digests;
}

/**
 * Whether the chain since its last start still matches the log. Every link must name the previous
 * digest and start where it ended, and every range must hash to what was written.
 */
async function verifyChain(chain: readonly Digest[], rows: readonly DigestRow[]): Promise<boolean> {
  let previous: Digest | null = null;
  for (const digest of chain) {
    if (
      previous !== null &&
      (digest.prev !== previous.sha256 || digest.fromId !== previous.lastId)
    ) {
      return false;
    }
    const range = rows.filter((row) => row.id > digest.fromId && row.id <= digest.lastId);
    if (range.length !== digest.rows) return false;
    if ((await hashRange(digest.prev, range)) !== digest.sha256) return false;
    previous = digest;
  }
  return true;
}

export interface DigestJobDeps {
  readonly db: AppDeps['db'];
  /** The backups bucket, to write the digest once. */
  readonly store: ObjectStore;
  /** The same bucket, to read the earlier digests. */
  readonly reader: ObjectReader;
}

/** The jobs Worker's nightly digest, after the export. It runs even when the export failed. */
export function createDigestJob(deps: DigestJobDeps): ScheduledJob {
  return {
    name: 'audit.digest',
    schedule: NIGHTLY_EXPORT,
    // After a restore the log is expected to differ; the chain starts again once the service opens.
    runsWhenClosed: false,
    async run({ logger }, now) {
      const stored = await readChain(deps.reader);
      const lastStart = stored.findLastIndex((digest) => digest === null || digest.prev === null);
      const chain = stored.slice(Math.max(lastStart, 0));
      const valid = chain.every((digest): digest is Digest => digest !== null);
      const fromId = valid && chain.length > 0 ? (chain[0]?.fromId ?? 0) : 0;
      let rows = await readAuditRowsAfter(deps.db, fromId);
      const verified = valid && chain.length > 0 && (await verifyChain(chain, rows));
      // A new chain covers the whole log as it now stands.
      if (!verified && fromId > 0) rows = await readAuditRowsAfter(deps.db, 0);

      const check: DigestCheck = stored.length === 0 ? 'first' : verified ? 'match' : 'mismatch';
      const last = verified ? chain.at(-1) : undefined;
      const start = last?.lastId ?? 0;
      const covered = rows.filter((row) => row.id > start);
      const prev = last?.sha256 ?? null;
      const digest: Digest = {
        v: 1,
        takenAt: now,
        prev,
        fromId: start,
        lastId: covered.at(-1)?.id ?? start,
        rows: covered.length,
        sha256: await hashRange(prev, covered),
        check,
      };
      if (!(await deps.store.putIfAbsent(digestKey(now, randomId()), JSON.stringify(digest)))) {
        throw new Error('The digest key already exists.');
      }
      const line = {
        event: 'audit.digest_written' as const,
        check,
        rows: digest.rows,
        lastId: digest.lastId,
      };
      if (check === 'mismatch') logger.error({ ...line, event: 'audit.digest_mismatch' });
      else logger.info(line);
    },
  };
}

/** A night's digest is looked for this long after it should exist (like the backup, D-108). */
export const DIGEST_STALE_AFTER_MS = 36 * 60 * 60 * 1000;
/**
 * The verdicts read by one daily check: those of the last day. The digest is written at 00:00 UTC and
 * read at 00:30, so each night's verdict is read exactly once, and one mismatch is one notice, never
 * one a day for as long as the object is kept.
 */
export const DIGEST_VERDICT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The API Worker's daily look at the digests: one notice if none was written for 36 hours, or if a
 * digest of the last day found a mismatch or does not parse. Every digest of that day counts, not only
 * the newest, so an object slipped in after a mismatch cannot cover it up.
 */
export function createDigestCheckJob(deps: Pick<AppDeps, 'db' | 'backups'>): ScheduledJob {
  return {
    name: 'audit.digest_check',
    schedule: DAILY,
    runsWhenClosed: false,
    async run(scope, now) {
      const recent = (await deps.backups.list(DIGEST_PREFIX))
        .map(({ key }) => ({ key, at: digestTime(key) }))
        .filter(({ at }) => at !== null && now - at <= DIGEST_STALE_AFTER_MS);
      let mismatch = false;
      for (const { key, at } of recent) {
        if (now - (at ?? 0) > DIGEST_VERDICT_WINDOW_MS) continue;
        const digest = await readDigest(deps.backups, key);
        if (digest === null || digest.check === 'mismatch') mismatch = true;
      }
      if (recent.length > 0 && !mismatch) return;
      scope.logger.error({ event: 'audit.digest_alert', missing: recent.length === 0, mismatch });
      await deps.db.commit([
        systemNotice(scope, { action: 'service.alert', kind: 'audit_digest' }, now),
      ]);
    },
  };
}
