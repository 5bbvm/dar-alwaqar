// Asks a reachable target, without credentials, whether Cloudflare Access answers for it (D-042,
// D-105, D-106). Before the deploy it protects the migration and the upload; straight after, it proves
// that the version now live is still behind Access.
import { accessVerdict } from './remote.ts';

export class AccessError extends Error {
  override readonly name = 'AccessError';
}

/** The page and an API route: an Access application limited to a path would leave one of them open. */
export const ACCESS_PATHS = ['/', '/api/health'] as const;
/** Only a request that got no answer is tried again: an answer without Access fails at once. */
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const TIMEOUT_MS = 15_000;

export interface AccessOptions {
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Throws unless every path answers through Access. Never reports the redirect, which names the team. */
export async function requireAccess(origin: string, options: AccessOptions = {}): Promise<void> {
  const send = options.fetch ?? fetch;
  const sleep = options.sleep ?? wait;
  for (const path of ACCESS_PATHS) {
    let response: Response | undefined;
    for (const delay of [0, ...RETRY_DELAYS_MS]) {
      if (delay > 0) await sleep(delay);
      try {
        response = await send(`${origin}${path}`, {
          redirect: 'manual',
          // Cloudflare refuses some libraries' default agents before Access answers (error 1010).
          headers: { 'user-agent': 'dar-alwaqar-deploy-check' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        break;
      } catch {
        // No answer: try again.
      }
    }
    if (response === undefined) throw new AccessError(`${path} did not answer`);
    if (accessVerdict(response.status, response.headers.get('location')) !== 'access') {
      throw new AccessError(`${path} answered ${response.status} without Cloudflare Access`);
    }
  }
}
