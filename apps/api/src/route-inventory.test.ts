// Every served route is in the contract, every contract route was declared through defineRoute, and
// the public ones are exactly the reviewed list (D-062). Deny-by-default cannot silently regress.
import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { declaredRoutes, routeKey } from './platform/http/define-route.ts';
import { NO_DB_DEPS } from './testing/deps.ts';

/** Routes anyone may call without signing in. Adding one is a reviewed change. */
const PUBLIC_ROUTES = ['GET /api/health'];

const app = createApp({ environment: 'production' }, NO_DB_DEPS, { logSink: () => {} });
const contract = app.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 't', version: '0' } });

const toOpenApiPath = (path: string): string => path.replaceAll(/:(\w+)/g, '{$1}');

const served = app.routes
  .filter((route) => route.method !== 'ALL')
  .map((route) => routeKey(route.method, toOpenApiPath(route.path)));

const documented = Object.entries(contract.paths ?? {}).flatMap(([path, item]) =>
  Object.keys(item ?? {}).map((method) => routeKey(method, path)),
);

describe('route inventory', () => {
  it('serves at least one route, so the checks below are not vacuous', () => {
    expect(served.length).toBeGreaterThan(0);
  });

  it('serves only routes that are in the contract', () => {
    expect(served.filter((key) => !documented.includes(key))).toEqual([]);
  });

  it('documents only routes declared through defineRoute', () => {
    expect(documented.filter((key) => !declaredRoutes().has(key))).toEqual([]);
  });

  it('has exactly the reviewed public routes', () => {
    const publicServed = served.filter((key) => declaredRoutes().get(key) === 'public');
    expect(publicServed.sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('applies middleware to every path, not just /api', () => {
    const middleware = app.routes.filter((route) => route.method === 'ALL').map((r) => r.path);
    expect(new Set(middleware)).toEqual(new Set(['/*']));
  });
});
