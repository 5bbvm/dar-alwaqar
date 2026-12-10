// Lazy chunks (D-101 item 1): a chunk that fails to load is told apart from any other error, so only
// a failed download leads to the one reload after a deploy (plan S7), never a bug in a screen.

export class ChunkLoadError extends Error {
  constructor(cause: unknown) {
    super('A part of the app failed to load', { cause });
    this.name = 'ChunkLoadError';
  }
}

/** Runs a dynamic import; a failure becomes a ChunkLoadError. */
export function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    throw new ChunkLoadError(error);
  });
}
