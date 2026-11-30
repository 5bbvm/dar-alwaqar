import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countResolutions, nonRegistryResolutions } from './lockfile.ts';

const registry = '    resolution: {integrity: sha512-AbC+/dEf123==}';

describe('nonRegistryResolutions', () => {
  it('accepts registry integrity resolutions', () => {
    expect(nonRegistryResolutions(`packages:\n  a@1.0.0:\n${registry}\n`)).toEqual([]);
  });

  it.each([
    ['a tarball URL', '{integrity: sha512-x, tarball: https://example.com/a.tgz}'],
    ['a bare tarball', '{tarball: https://example.com/a.tgz}'],
    ['a git repository', '{type: git, repo: https://example.com/a.git, commit: abc}'],
    ['a local directory', '{directory: ../a, type: directory}'],
    ['an empty resolution', ''],
  ])('rejects %s', (_label, resolution) => {
    const lockfile = `packages:\n${registry}\n    resolution: ${resolution}\n`;
    expect(nonRegistryResolutions(lockfile)).toEqual([{ line: 3, resolution }]);
  });

  it('handles CRLF line endings', () => {
    expect(nonRegistryResolutions(`a:\r\n${registry}\r\n`)).toEqual([]);
  });
});

describe('the repository lockfile', () => {
  it('has only registry resolutions', () => {
    const lockfile = readFileSync('pnpm-lock.yaml', 'utf8');
    expect(countResolutions(lockfile)).toBeGreaterThan(0);
    expect(nonRegistryResolutions(lockfile)).toEqual([]);
  });
});
