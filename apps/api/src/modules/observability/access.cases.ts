// The access cases of the report endpoints (D-086, D-109): public, so every caller gets the same 204.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const ERROR = { kind: 'uncaught', name: 'TypeError', area: 'login', release: null };
const VITALS = { area: 'login', device: 'phone', lcpMs: 1200 };

export const observabilityAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/reports/error',
    cases: [{ kind: 'public', request: { body: ERROR }, status: 204 }],
  },
  {
    route: 'POST /api/reports/vitals',
    cases: [{ kind: 'public', request: { body: VITALS }, status: 204 }],
  },
];
