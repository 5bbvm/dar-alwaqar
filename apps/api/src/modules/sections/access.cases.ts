// The access cases of the sections' routes (D-086, T1.2): admins only. A person's ID is no section's.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const FIELDS = { gender: 'male', groupLink: null };

const onSection = (
  method: string,
  rest: string,
  status: number,
  body?: unknown,
): RouteAccessCases => {
  const request = (section: string) => ({
    path: `/api/admin/sections/${section}${rest.replace('{teacherId}', '{teacher}')}`,
    ...(body === undefined ? {} : { body }),
  });
  return {
    route: `${method} /api/admin/sections/{sectionId}${rest}`,
    cases: [
      { kind: 'own', role: 'admin', request: request('{section}'), status },
      { kind: 'foreign', role: 'admin', request: request('{erased}') },
    ],
  };
};

export const sectionsAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/admin/sections',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { ...FIELDS, sectionId: '{fresh}', name: 'Synthetic {fresh}' } },
        status: 204,
      },
    ],
  },
  onSection('PUT', '', 204, { ...FIELDS, name: 'Synthetic {fresh}', version: 1 }),
  onSection('POST', '/archive', 204, { version: 1 }),
  onSection('PUT', '/schedule', 200, {
    version: 1,
    from: '{tomorrow}',
    slots: [{ weekday: 0, startsMinute: 960, endsMinute: 1050 }],
    acceptClashes: false,
  }),
  onSection('PUT', '/teachers/{teacherId}', 200, { acceptClashes: false }),
  onSection('DELETE', '/teachers/{teacherId}', 204),
];
