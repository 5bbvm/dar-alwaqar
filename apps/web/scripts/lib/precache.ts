// The service worker's precache list and version, from the main build's Vite manifest (T0.7 plan
// P3.3): the shell `/`, then the entry's static closure (its chunks, CSS and the files that CSS
// uses, such as the font). Dynamic imports (the role layouts) are never followed, so a role's code
// is cached only on a device that loaded it (V8). Of the fonts, only the preloaded 400 weight is
// listed; the 600 weight loads lazily, on first use (V8).
import { createHash } from 'node:crypto';
import { PRELOADED_FONT } from './font-preload.ts';

export interface ManifestChunk {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
  readonly assets?: readonly string[];
}

export type ViteManifest = Readonly<Record<string, ManifestChunk>>;

export const ENTRY = 'index.html';

export function precacheList(manifest: ViteManifest): string[] {
  const entry = manifest[ENTRY];
  if (entry?.isEntry !== true) throw new Error(`the manifest has no ${ENTRY} entry`);
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (chunk === undefined) throw new Error(`the manifest has no chunk ${key}`);
    files.add(chunk.file);
    for (const file of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      if (!file.endsWith('.woff2') || PRELOADED_FONT.test(file)) files.add(file);
    }
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(ENTRY);
  return ['/', ...[...files].sort().map((file) => `/${file}`)];
}

/**
 * A short hash of the shell (the list and the page) and of the worker's own source, so any change,
 * the caching rules included, makes a new version whose caches start empty.
 */
export function precacheVersion(
  list: readonly string[],
  indexHtml: string,
  workerSource: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify(list))
    .update('\0')
    .update(indexHtml)
    .update('\0')
    .update(workerSource)
    .digest('hex')
    .slice(0, 16);
}
