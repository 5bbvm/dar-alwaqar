// Each role's layout is its own chunk, loaded only for that role (design §4, D-100). These four
// literal imports are the only way into roles/: the admin code never reaches another role's path.
import type { Role } from '@dar-alwaqar/shared';
import type { ComponentType } from 'react';
import type { RoleLayoutProps } from '../features/shell/types.ts';
import { loadChunk } from '../platform/pwa/chunk.ts';

export interface LayoutModule {
  readonly default: ComponentType<RoleLayoutProps>;
}

export type LayoutLoaders = Readonly<Record<Role, () => Promise<LayoutModule>>>;

export const roleLayouts: LayoutLoaders = {
  admin: () => import('../roles/admin/layout.tsx'),
  teacher: () => import('../roles/teacher/layout.tsx'),
  parent: () => import('../roles/parent/layout.tsx'),
  student: () => import('../roles/student/layout.tsx'),
};

/**
 * Wraps each loader so it fetches once: an early start from the role hint and the later render
 * share one request. A failed load is a ChunkLoadError and is forgotten, so a retry fetches again.
 */
export function shareLoads(loaders: LayoutLoaders): LayoutLoaders {
  const shared = (load: () => Promise<LayoutModule>) => {
    let pending: Promise<LayoutModule> | undefined;
    return () => {
      pending ??= loadChunk(load).catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
      return pending;
    };
  };
  return {
    admin: shared(loaders.admin),
    teacher: shared(loaders.teacher),
    parent: shared(loaders.parent),
    student: shared(loaders.student),
  };
}
