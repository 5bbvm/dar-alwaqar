// The per-IP limit in front of every endpoint that can verify a password (D-025). It is skipped when
// there is no client address, which happens only in local development.
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { IP_LIMIT_RETRY_AFTER_SECONDS } from '../model.ts';
import type { AccountsContext } from './context.ts';

export async function enforceIpLimit(
  context: AccountsContext,
  scope: RequestScope,
  ip: string | null,
): Promise<void> {
  if (ip === null) return;
  if ((await context.deps.loginIpLimiter.limit({ key: ip })).success) return;
  scope.logger.warn({ event: 'auth.login_failed', reason: 'ip_limited' });
  throw new AppError(429, 'too_many_attempts', { retryAfterSeconds: IP_LIMIT_RETRY_AFTER_SECONDS });
}
