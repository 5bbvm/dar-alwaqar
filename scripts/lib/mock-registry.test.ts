import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildPackage, createTarball, integrity, tarballPath } from './mock-registry.ts';

const BLOCK = 512;

function readTar(data: Buffer): Record<string, string> {
  const tar = gunzipSync(data);
  const files: Record<string, string> = {};
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const size = Number.parseInt(
      header.subarray(124, 136).toString('utf8').replace(/\0.*$/s, ''),
      8,
    );
    const stored = Number.parseInt(header.subarray(148, 154).toString('utf8'), 8);
    const blank = Buffer.from(header);
    blank.fill(0x20, 148, 156);
    expect(blank.reduce((sum, byte) => sum + byte, 0)).toBe(stored);
    files[name] = tar.subarray(offset + BLOCK, offset + BLOCK + size).toString('utf8');
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}

describe('createTarball', () => {
  it('writes a gzipped ustar archive under package/ with valid checksums', () => {
    const files = readTar(createTarball({ 'package.json': '{"name":"x"}', 'a.js': '' }));
    expect(files).toEqual({ 'package/package.json': '{"name":"x"}', 'package/a.js': '' });
  });

  it('pads content to whole blocks', () => {
    const big = 'x'.repeat(BLOCK + 1);
    expect(readTar(createTarball({ 'big.txt': big }))['package/big.txt']).toBe(big);
  });
});

describe('integrity', () => {
  it('is the sha512 SRI string', () => {
    const data = Buffer.from('abc');
    const expected = createHash('sha512').update(data).digest('base64');
    expect(integrity(data)).toBe(`sha512-${expected}`);
  });
});

describe('tarballPath', () => {
  it('uses the unscoped base name for the file', () => {
    expect(tarballPath('@s/pkg', '1.0.0')).toBe('/@s/pkg/-/pkg-1.0.0.tgz');
    expect(tarballPath('pkg', '2.0.0')).toBe('/pkg/-/pkg-2.0.0.tgz');
  });
});

describe('buildPackage', () => {
  const now = new Date('2026-12-01T00:00:00.000Z');
  const built = buildPackage(
    {
      name: '@s/pkg',
      versions: [
        { version: '1.0.0', publishedDaysAgo: 30, trust: 'trusted-publisher' },
        { version: '1.1.0', publishedDaysAgo: 10, trust: 'provenance' },
        {
          version: '1.2.0',
          publishedDaysAgo: 2,
          dependencies: { dep: '1.0.0' },
          scripts: { postinstall: 'node x' },
        },
      ],
    },
    'http://127.0.0.1:1',
    now,
  );
  const versions = built.packument['versions'] as Record<string, Record<string, unknown>>;
  const dist = (version: string): Record<string, unknown> =>
    versions[version]?.['dist'] as Record<string, unknown>;

  it('lists every version with publish times, created and modified', () => {
    expect(built.packument['dist-tags']).toEqual({ latest: '1.2.0' });
    expect(built.packument['time']).toEqual({
      '1.0.0': '2026-11-01T00:00:00.000Z',
      '1.1.0': '2026-11-21T00:00:00.000Z',
      '1.2.0': '2026-11-29T00:00:00.000Z',
      created: '2026-11-01T00:00:00.000Z',
      modified: '2026-11-29T00:00:00.000Z',
    });
  });

  it('records trust evidence per version', () => {
    expect(versions['1.0.0']?.['_npmUser']).toMatchObject({ trustedPublisher: { id: 'github' } });
    expect(dist('1.0.0')['attestations']).toBeDefined();
    expect(versions['1.1.0']?.['_npmUser']).toEqual({ name: 'mock-publisher' });
    expect(dist('1.1.0')['attestations']).toBeDefined();
    expect(dist('1.2.0')['attestations']).toBeUndefined();
  });

  it('serves a tarball whose integrity matches the packument', () => {
    const path = '/@s/pkg/-/pkg-1.2.0.tgz';
    const data = built.tarballs.get(path);
    expect(data).toBeDefined();
    expect(dist('1.2.0')['tarball']).toBe(`http://127.0.0.1:1${path}`);
    expect(dist('1.2.0')['integrity']).toBe(integrity(data ?? Buffer.alloc(0)));
    const manifest = JSON.parse(readTar(data ?? Buffer.alloc(0))['package/package.json'] ?? '{}');
    expect(manifest).toEqual({
      name: '@s/pkg',
      version: '1.2.0',
      dependencies: { dep: '1.0.0' },
      scripts: { postinstall: 'node x' },
    });
  });
});
