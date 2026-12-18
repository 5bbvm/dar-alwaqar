// The web app's reports (T0.8e, D-109): its errors and its field Web Vitals, sent to our own API, so no
// third party and no CSP change. Public, because an error can happen before sign-in, and therefore
// capped: a small body, a per-IP limit per kind of report (D-025), and no database access at all.
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { ErrorReportSchema, REPORT_BODY_LIMIT_BYTES, VitalsReportSchema } from './model.ts';

export const errorReportRoute = defineRoute({
  method: 'post',
  path: '/api/reports/error',
  access: 'public',
  bodyLimitBytes: REPORT_BODY_LIMIT_BYTES,
  summary: 'Report an error in the web app: closed lists only, no message or stack',
  request: {
    body: { required: true, content: { 'application/json': { schema: ErrorReportSchema } } },
  },
  responses: { 204: { description: 'Received, or dropped over the limit' } },
});

export const vitalsReportRoute = defineRoute({
  method: 'post',
  path: '/api/reports/vitals',
  access: 'public',
  bodyLimitBytes: REPORT_BODY_LIMIT_BYTES,
  summary: "Report one page view's LCP, INP and CLS",
  request: {
    body: { required: true, content: { 'application/json': { schema: VitalsReportSchema } } },
  },
  responses: { 204: { description: 'Received, or dropped over the limit' } },
});

/**
 * Whether this address may report once more. Each kind has its own budget, so a classroom behind one
 * address that sends many vitals reports can still report its errors. Over the limit the report is
 * dropped with the same 204: a sender learns nothing.
 */
async function withinLimit(deps: AppDeps, kind: 'error' | 'vitals', ip: string | undefined) {
  return (await deps.reportIpLimiter.limit({ key: `${kind}:${ip ?? 'unknown'}` })).success;
}

export function registerReportRoutes(app: ApiApp, deps: AppDeps): void {
  app.openapi(errorReportRoute, async (c) => {
    const report = c.req.valid('json');
    if (await withinLimit(deps, 'error', c.req.header('cf-connecting-ip'))) {
      c.var.scope.logger.warn({ event: 'browser.error', ...report });
      // A dropped connection on mobile data is not the app failing: it never counts towards an alert.
      if (report.kind !== 'network') deps.errors.count('browser', report.kind);
    }
    return c.body(null, 204);
  });

  app.openapi(vitalsReportRoute, async (c) => {
    const report = c.req.valid('json');
    if (await withinLimit(deps, 'vitals', c.req.header('cf-connecting-ip'))) {
      c.var.scope.logger.info({ event: 'browser.vitals', ...report });
    }
    return c.body(null, 204);
  });
}

export const observabilityModule: ApiModule = {
  name: 'observability',
  register: registerReportRoutes,
};
