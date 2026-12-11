import { describe, expect, it, vi } from 'vitest';
import { ChunkLoadError } from '../platform/pwa/chunk.ts';
import { type LayoutLoaders, type LayoutModule, roleLayouts, shareLoads } from './role-layouts.ts';

const MODULE: LayoutModule = { default: () => null };

describe('shareLoads', () => {
  it('fetches each layout once, however often it is asked for', async () => {
    const admin = vi.fn(async () => MODULE);
    const shared = shareLoads({ ...roleLayouts, admin });
    await Promise.all([shared.admin(), shared.admin()]);
    expect(admin).toHaveBeenCalledOnce();
  });

  it('reports a failed load as a ChunkLoadError and forgets it, so a retry fetches again', async () => {
    const teacher = vi
      .fn<() => Promise<LayoutModule>>()
      .mockRejectedValueOnce(new Error('chunk'))
      .mockResolvedValueOnce(MODULE);
    const shared = shareLoads({ ...roleLayouts, teacher });
    await expect(shared.teacher()).rejects.toBeInstanceOf(ChunkLoadError);
    await expect(shared.teacher()).resolves.toBe(MODULE);
    expect(teacher).toHaveBeenCalledTimes(2);
  });

  it('keeps every role on its own loader', async () => {
    const loaders = Object.fromEntries(
      (['admin', 'teacher', 'parent', 'student'] as const).map((role) => [
        role,
        vi.fn(async () => MODULE),
      ]),
    ) as unknown as LayoutLoaders & Record<string, ReturnType<typeof vi.fn>>;
    const shared = shareLoads(loaders);
    await shared.parent();
    await shared.student();
    expect(loaders.parent).toHaveBeenCalledOnce();
    expect(loaders.student).toHaveBeenCalledOnce();
    expect(loaders.admin).not.toHaveBeenCalled();
    expect(loaders.teacher).not.toHaveBeenCalled();
  });
});

describe('roleLayouts', () => {
  it('loads each role its own layout component', async () => {
    for (const role of ['admin', 'teacher', 'parent', 'student'] as const) {
      const module = await roleLayouts[role]();
      expect(typeof module.default).toBe('function');
    }
  });
});
