import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SecretsFileError, secretsJson, writeSecretsFile } from './secrets-file.ts';

const NAMES = ['A_KEY', 'B_KEY'];

describe('secretsJson', () => {
  it('adds an optional secret only when it has a value', () => {
    const source = { A_KEY: 'a', B_KEY: 'b', OPT: 'o' };
    expect(JSON.parse(secretsJson(NAMES, source, ['OPT']))).toEqual({
      A_KEY: 'a',
      B_KEY: 'b',
      OPT: 'o',
    });
    expect(JSON.parse(secretsJson(NAMES, { ...source, OPT: ' ' }, ['OPT']))).toEqual({
      A_KEY: 'a',
      B_KEY: 'b',
    });
    expect(JSON.parse(secretsJson(NAMES, { A_KEY: 'a', B_KEY: 'b' }, ['OPT']))).toEqual({
      A_KEY: 'a',
      B_KEY: 'b',
    });
  });

  it('holds exactly the required names, values kept literally', () => {
    const json = secretsJson(NAMES, { A_KEY: 'a$HOME${X}', B_KEY: 'b', OTHER: 'o' });
    expect(JSON.parse(json)).toEqual({ A_KEY: 'a$HOME${X}', B_KEY: 'b' });
  });

  it.each([
    ['a missing value', { A_KEY: 'a' }, 'B_KEY'],
    ['an empty value', { A_KEY: 'a', B_KEY: '' }, 'B_KEY'],
    ['a blank value', { A_KEY: ' ', B_KEY: 'b' }, 'A_KEY'],
  ])('refuses %s and names only the secret', (_label, source, name) => {
    expect(() => secretsJson(NAMES, source)).toThrow(SecretsFileError);
    expect(() => secretsJson(NAMES, source)).toThrow(`missing or empty secrets: ${name}`);
  });

  it('refuses an empty name list', () => {
    expect(() => secretsJson([], {})).toThrow('no secret names');
  });

  it('never puts a value in its error', () => {
    try {
      secretsJson(NAMES, { A_KEY: 'super-secret-value' });
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-value');
    }
  });
});

describe('writeSecretsFile', () => {
  let dir = '';
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });

  it('creates the file once, readable only by its owner', () => {
    dir = mkdtempSync(join(tmpdir(), 'secrets-'));
    const path = join(dir, 'secrets.json');
    writeSecretsFile(path, '{"A":"1"}');
    expect(readFileSync(path, 'utf8')).toBe('{"A":"1"}');
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(() => writeSecretsFile(path, '{}')).toThrow();
  });
});
