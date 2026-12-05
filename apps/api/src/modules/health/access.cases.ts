// The access cases of the health route (D-086): public, so an anonymous request reaches the handler.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const healthAccessCases: readonly RouteAccessCases[] = [
  { route: 'GET /api/health', cases: [{ kind: 'public', status: 200 }] },
];
