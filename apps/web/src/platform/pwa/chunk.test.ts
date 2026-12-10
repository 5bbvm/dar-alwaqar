import { describe, expect, it } from 'vitest';
import { ChunkLoadError, loadChunk } from './chunk.ts';

describe('loadChunk', () => {
  it('passes a loaded module through', async () => {
    await expect(loadChunk(async () => 'module')).resolves.toBe('module');
  });

  it('turns a failed load into a ChunkLoadError that keeps the cause', async () => {
    const cause = new TypeError('Failed to fetch dynamically imported module');
    const error = await loadChunk(async () => Promise.reject(cause)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChunkLoadError);
    expect((error as ChunkLoadError).cause).toBe(cause);
    expect((error as ChunkLoadError).name).toBe('ChunkLoadError');
  });
});
