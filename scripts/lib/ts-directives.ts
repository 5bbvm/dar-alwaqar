// Bans the directive that disables type-checking for a whole file. Biome's noTsIgnore rule covers
// the per-line directive; nothing in Biome covers this one. The string is assembled so this file
// passes its own check.
const DIRECTIVE = `@ts-${'nocheck'}`;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;

export function isSourceFile(path: string): boolean {
  return SOURCE_FILE.test(path);
}

/** Returns "path:line" for every line that contains the directive. */
export function findNocheck(path: string, content: string): string[] {
  return content
    .split(/\r?\n/)
    .flatMap((line, index) => (line.includes(DIRECTIVE) ? [`${path}:${index + 1}`] : []));
}
