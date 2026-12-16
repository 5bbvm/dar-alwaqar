import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, requireEnv, UsageError, writeOutput } from './cli.ts';

describe('requireEnv', () => {
  it('returns a set variable and names a missing one', () => {
    expect(requireEnv({ A: 'x' }, 'A')).toBe('x');
    expect(() => requireEnv({ A: '' }, 'A')).toThrow('A is not set');
    expect(() => requireEnv({}, 'B')).toThrow(UsageError);
  });
});

describe('writeOutput', () => {
  let dir = '';
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });

  it('appends name=value to GITHUB_OUTPUT', () => {
    dir = mkdtempSync(join(tmpdir(), 'output-'));
    const file = join(dir, 'out');
    writeOutput({ GITHUB_OUTPUT: file }, 'fix_path', 'apps/api/data-fixes/0001_x.sql');
    writeOutput({ GITHUB_OUTPUT: file }, 'action', 'migrate');
    writeOutput({ GITHUB_OUTPUT: file }, 'empty', '');
    expect(readFileSync(file, 'utf8')).toBe(
      'fix_path=apps/api/data-fixes/0001_x.sql\naction=migrate\nempty=\n',
    );
  });

  it('does nothing outside Actions', () => {
    expect(() => writeOutput({}, 'a', 'b')).not.toThrow();
  });

  it.each([
    ['a newline in the value', 'a', 'x\ninjected=1'],
    ['a space in the value', 'a', 'x y'],
    ['an odd name', 'A-B', 'x'],
  ])('refuses %s', (_label, name, value) => {
    expect(() => writeOutput({ GITHUB_OUTPUT: 'unused' }, name, value)).toThrow(
      'refusing to write output',
    );
  });
});

describe('main', () => {
  it('turns an error into one stderr line and exit code 1', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const before = process.exitCode;
    await main(() => {
      throw new Error('boom');
    });
    expect(write).toHaveBeenCalledWith('boom\n');
    expect(process.exitCode).toBe(1);
    process.exitCode = before;
    write.mockRestore();
  });

  it('runs a passing step without touching the exit code', async () => {
    const before = process.exitCode;
    await main(async () => {});
    expect(process.exitCode).toBe(before);
  });

  it('reports a non-Error throw generically', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const before = process.exitCode;
    await main(() => {
      throw 'x';
    });
    expect(write).toHaveBeenCalledWith('failed\n');
    process.exitCode = before;
    write.mockRestore();
  });
});
