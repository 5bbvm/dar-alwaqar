// Every error boundary reports what it caught (T0.8e, D-109): a source scan, so a boundary added later
// without a report fails here instead of hiding its errors.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The body of each `componentDidCatch`, up to its closing brace at the same indent. */
function catchBodies(text: string): string[] {
  const bodies: string[] = [];
  const opening = /^( *)(?:override )?componentDidCatch\([^)]*\)[^{]*\{$/gm;
  for (let match = opening.exec(text); match !== null; match = opening.exec(text)) {
    const end = text.indexOf(`\n${match[1]}}`, match.index);
    bodies.push(text.slice(match.index, end));
  }
  return bodies;
}

describe('the error boundaries', () => {
  const found = sources(src).flatMap((file) =>
    catchBodies(readFileSync(file, 'utf8')).map((body) => ({
      file: relative(src, file).replaceAll('\\', '/'),
      body,
    })),
  );

  it('are the three known ones', () => {
    expect(found.map(({ file }) => file).sort()).toEqual([
      'app/app.tsx',
      'features/shell/lazy-sheet.tsx',
      'features/shell/role-shell.tsx',
    ]);
  });

  it('each report what they caught, as a chunk failure or a render error', () => {
    for (const { file, body } of found) {
      expect(body, file).toContain(
        "sendErrorReport(error instanceof ChunkLoadError ? 'chunk' : 'render', error);",
      );
    }
  });
});
