import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GITLEAKS_VERSION, gitleaksArgs, installHint, isScanMode } from './gitleaks.ts';

describe('gitleaksArgs', () => {
  it('scans staged changes, history or the working folder, always redacted and failing on findings', () => {
    expect(gitleaksArgs('staged').slice(0, 3)).toEqual(['git', '--pre-commit', '--staged']);
    expect(gitleaksArgs('history')[0]).toBe('git');
    expect(gitleaksArgs('dir').slice(0, 2)).toEqual(['dir', '.']);
    for (const mode of ['staged', 'history', 'dir'] as const) {
      expect(gitleaksArgs(mode)).toEqual(expect.arrayContaining(['--redact', '--exit-code', '1']));
    }
  });

  it('accepts only known modes', () => {
    expect(isScanMode('dir')).toBe(true);
    expect(isScanMode('everything')).toBe(false);
    expect(isScanMode(undefined)).toBe(false);
  });

  it('explains how to install and verify the pinned version', () => {
    expect(installHint()).toContain(GITLEAKS_VERSION);
    expect(installHint()).toMatch(/SHA-256/);
  });
});

// Runs the real binary against the project's .gitleaks.toml. Values are assembled at runtime so the
// repository's own scan never sees them.
// Each test runs the real gitleaks binary, which slows down under the fully parallel `pnpm check`; the
// default 5 s limit timed out there (T0.7b, D-103). The API's tooling tests get 60 s for the same reason.
describe('project gitleaks rules', { timeout: 30_000 }, () => {
  const binary = process.env['GITLEAKS_BIN'] || 'gitleaks';
  const config = resolve('.gitleaks.toml');
  const folder = mkdtempSync(join(tmpdir(), 'gitleaks-rules-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const scan = (content: string): number => {
    writeFileSync(join(folder, 'sample.txt'), content);
    const result = spawnSync(
      binary,
      ['dir', folder, '--config', config, '--no-banner', '--exit-code', '1'],
      {
        encoding: 'utf8',
      },
    );
    if (result.error !== undefined) throw result.error;
    return result.status ?? -1;
  };

  it('is installed at the pinned version', () => {
    const result = spawnSync(binary, ['version'], { encoding: 'utf8' });
    expect(result.stdout.trim()).toBe(GITLEAKS_VERSION);
  });

  it.each([
    ['a local mobile number', `call 07${'9'}1234567 today`],
    ['an international mobile number', `call +962 7${'8'} 123 4567`],
    ['a personal email address', `mail someone${'@'}mail.test-domain.com`],
    ['a GitHub token', `token = "ghp_${'A1b2C3d4E5f6G7h8I9j0'}K1l2M3n4O5p6Q7r8"`],
    ['a Cloudflare Access client secret', `cfast_${'A1b2C3d4E5f6'.repeat(4)}`],
    [
      'an age post-quantum private key',
      `AGE-SECRET-KEY-PQ-1${'Q9P8Z7R6Y5'.repeat(6).slice(0, 58)}`,
    ],
  ])('flags %s', (_label, content) => {
    expect(scan(content)).toBe(1);
  });

  it.each([
    ['an example.com address', `user${'@'}example.com`],
    ['a GitHub noreply address', `1+someone${'@'}users.noreply.github.com`],
    ['the co-author trailer', `Co-Authored-By: Claude <noreply${'@'}anthropic.com>`],
    ["GitHub's web-flow address", `committer noreply${'@'}github.com`],
    ['an age public key', `age1pq1${'q9p8z7r6y5'.repeat(195)}`],
    ['ordinary numbers', 'order 1234567890 and version 7.0.2'],
  ])('allows %s', (_label, content) => {
    expect(scan(content)).toBe(0);
  });
});
