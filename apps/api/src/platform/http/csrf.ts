// CSRF defence for every request that may change state (ARCHITECTURE §Security 4, D-080). There is
// no CORS and a single app origin, so a browser request is legitimate only if it comes from that
// origin. `Origin` must equal `APP_ORIGIN` exactly (the string "null" never does), and a present
// `Sec-Fetch-Site` must be `same-origin`. A request with no `Origin` must carry
// `Sec-Fetch-Site: same-origin`, so the fallback is only ever a browser-attested one.
import type { MiddlewareHandler } from 'hono';
import { AppError } from './problem.ts';
import type { AppEnv } from './types.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrf(appOrigin: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    const refused =
      origin === undefined
        ? site !== 'same-origin'
        : origin !== appOrigin || (site !== undefined && site !== 'same-origin');
    if (refused) throw new AppError(403, 'cross_origin_request');
    return next();
  };
}
