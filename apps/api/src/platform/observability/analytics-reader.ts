// Reading the error counts back (T0.8e, D-109): Analytics Engine's SQL API, with a read-only token
// the account holder creates ("Account Analytics: Read"). Cloudflare documents a Worker binding for
// this too, but not its price or limits, so the documented and priced API is used (D-106 answer 5,
// maintainer's answer 15). The token reaches only the alert job, never a request handler.
import { ConfigError } from '../config/schema.ts';

/** `<account ID>:<token>`, one optional secret, so the account ID stays out of the public repository. */
const ACCESS = /^([0-9a-f]{32}):([A-Za-z0-9_-]{30,100})$/;

export interface AnalyticsAccess {
  readonly accountId: string;
  readonly token: string;
}

/** The secret's value, or null while the account holder has not set it. Never echoes the value. */
export function parseAnalyticsAccess(env: unknown): AnalyticsAccess | null {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, 'ANALYTICS_READ') : undefined;
  if (value === undefined || value === '') return null;
  const match = typeof value === 'string' ? ACCESS.exec(value) : null;
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new ConfigError([{ path: 'ANALYTICS_READ', code: 'invalid_format' }]);
  }
  return { accountId: match[1], token: match[2] };
}

export class AnalyticsUnavailableError extends Error {
  override readonly name = 'AnalyticsUnavailableError';
}

export interface AnalyticsReader {
  /** The result rows of one SELECT. Throws `AnalyticsUnavailableError` on any failure. */
  query(sql: string): Promise<readonly unknown[]>;
}

/** One answer can take this long; the job runs every five minutes. */
const QUERY_TIMEOUT_MS = 10_000;

export function createAnalyticsReader(
  access: AnalyticsAccess,
  fetchImpl: typeof fetch = fetch,
): AnalyticsReader {
  const url = `https://api.cloudflare.com/client/v4/accounts/${access.accountId}/analytics_engine/sql`;
  return {
    async query(sql) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${access.token}` },
          body: sql,
          signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
        });
      } catch {
        throw new AnalyticsUnavailableError('The analytics API did not answer.');
      }
      if (!response.ok) {
        await response.body?.cancel();
        // The status only: Cloudflare's error text could echo the query or the account.
        throw new AnalyticsUnavailableError(`The analytics API answered ${response.status}.`);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new AnalyticsUnavailableError('The analytics API answered something else than JSON.');
      }
      const data = (body as { data?: unknown } | null)?.data;
      if (!Array.isArray(data)) {
        throw new AnalyticsUnavailableError('The analytics API answered without rows.');
      }
      return data;
    },
  };
}
