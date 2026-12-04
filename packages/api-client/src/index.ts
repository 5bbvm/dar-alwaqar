// The web app's typed API client (D-059). Types come only from the generated contract schema.
import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './schema.gen.ts';

export type { components, paths } from './schema.gen.ts';
export type ApiClient = Client<paths>;

/**
 * `baseUrl` is the app's own origin: the Worker serves the SPA and the API from one origin, so
 * cookies stay same-origin. `fetchImpl` defaults to the global fetch.
 */
export function createApiClient(baseUrl: string, fetchImpl?: typeof fetch): ApiClient {
  return createClient<paths>({
    baseUrl,
    credentials: 'same-origin',
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
  });
}
