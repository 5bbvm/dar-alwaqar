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
import { COMPONENT_IDS } from '../model/actions.ts';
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
import { type DigestRow, lastEntryAt, readAuditRowsAfter } from '../repository.ts';
import { systemNotice } from './notices.ts';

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

/**
 * The log as hashed: each row's canonical line, made once, with the IDs in order. Measured in Node,
 * 20,000 rows take about 90 ms of CPU and 18 MB, 100,000 about 400 ms and 106 MB (D-109), against the
 * jobs Worker's 300 ms and 128 MB, which the export shares: past DIGEST_ROWS_WARNING the digest is
 * written with a warning, and the next step is to page the read.
 */
interface HashedLog {
  readonly ids: readonly number[];
  readonly lines: readonly string[];
}

export const DIGEST_ROWS_WARNING = 30_000;

const toLog = (rows: readonly DigestRow[]): HashedLog => ({
  ids: rows.map((row) => row.id),
  lines: rows.map(canonicalLine),
});

/** The index of the first ID greater than `id` (the IDs are ascending). */
function after(ids: readonly number[], id: number): number {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((ids[middle] ?? 0) <= id) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The rows with fromId < id <= lastId: their count and their hash after `prev`. */
async function hashRange(
  log: HashedLog,
  prev: string | null,
  fromId: number,
  lastId: number,
): Promise<{ readonly rows: number; readonly sha256: string }> {
  const start = after(log.ids, fromId);
  const end = Math.max(start, after(log.ids, lastId));
  return {
    rows: end - start,
    sha256: await sha256Hex(chainText(prev, log.lines.slice(start, end))),
  };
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
 * digest and start where it ended, and every range must hash to what was written. The newest digest
 * must also match the whole log up to its last row: the chain's first digests expire after 40 days,
 * and the rows they covered would otherwise go unchecked. `rows` is the whole log.
 */
async function verifyChain(chain: readonly Digest[], log: HashedLog): Promise<boolean> {
  const newest = chain.at(-1);
  if (newest === undefined) return false;
  if ((await hashRange(log, null, 0, newest.lastId)).sha256 !== newest.allSha256) return false;
  let previous: Digest | null = null;
  for (const digest of chain) {
    if (
      previous !== null &&
      (digest.prev !== previous.sha256 || digest.fromId !== previous.lastId)
    ) {
      return false;
    }
    const range = await hashRange(log, digest.prev, digest.fromId, digest.lastId);
    if (range.rows !== digest.rows || range.sha256 !== digest.sha256) return false;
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
      // The whole log, every night: the newest digest is checked against all of it.
      const log = toLog(await readAuditRowsAfter(deps.db, 0));
      const verified = valid && (await verifyChain(chain, log));

      const check: DigestCheck = stored.length === 0 ? 'first' : verified ? 'match' : 'mismatch';
      const last = verified ? chain.at(-1) : undefined;
      const start = last?.lastId ?? 0;
      const prev = last?.sha256 ?? null;
      const lastId = Math.max(start, log.ids.at(-1) ?? 0);
      const range = await hashRange(log, prev, start, lastId);
      const digest: Digest = {
        v: 1,
        takenAt: now,
        prev,
        fromId: start,
        lastId,
        rows: range.rows,
        sha256: range.sha256,
        allSha256: (await hashRange(log, null, 0, lastId)).sha256,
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
      else if (log.ids.length > DIGEST_ROWS_WARNING) logger.warn(line);
      else logger.info(line);
    },
  };
}

/** A night's digest is looked for this long after it should exist (like the backup, D-108). */
export const DIGEST_STALE_AFTER_MS = 36 * 60 * 60 * 1000;
/**
 * How far back one daily check reads verdicts: two days, so a mismatch is still raised the next day
 * if a check failed. A verdict older than the last `audit_digest` notice was already told, so one
 * mismatch is one notice, never one a day for as long as the object is kept.
 */
export const DIGEST_VERDICT_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * The API Worker's daily look at the digests: one notice if none was written for 36 hours, or if a
 * digest not yet told about found a mismatch or does not parse. Every such digest counts, not only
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
      const told =
        (await lastEntryAt(deps.db, 'service.alert', COMPONENT_IDS['audit-digest'])) ?? -1;
      let mismatch = false;
      for (const { key, at } of recent) {
        if (at === null || now - at > DIGEST_VERDICT_WINDOW_MS || at <= told) continue;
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
