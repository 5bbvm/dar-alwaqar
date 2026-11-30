// Builders for the local mock npm registry used by scripts/verify-supply-chain.ts (D-054).
// Everything is synthetic and served only on 127.0.0.1.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const BLOCK = 512;

function tarHeader(path: string, size: number): Buffer {
  const header = Buffer.alloc(BLOCK, 0);
  const write = (value: string, offset: number, length: number): void => {
    header.write(value.slice(0, length), offset, length, 'utf8');
  };
  const octal = (value: number, length: number): string =>
    `${value.toString(8).padStart(length - 1, '0')}\0`;
  write(path, 0, 100);
  write(octal(0o644, 8), 100, 8);
  write(octal(0, 8), 108, 8);
  write(octal(0, 8), 116, 8);
  write(octal(size, 12), 124, 12);
  write(octal(0, 12), 136, 12);
  write('        ', 148, 8); // checksum placeholder: eight spaces
  write('0', 156, 1);
  write('ustar\0', 257, 6);
  write('00', 263, 2);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return header;
}

/** A gzipped tar holding the given files under `package/`, as npm tarballs do. */
export function createTarball(files: Readonly<Record<string, string>>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    parts.push(tarHeader(`package/${name}`, data.length), data);
    const padding = (BLOCK - (data.length % BLOCK)) % BLOCK;
    parts.push(Buffer.alloc(padding, 0));
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0));
  return gzipSync(Buffer.concat(parts));
}

/** The Subresource Integrity string npm uses for a tarball. */
export function integrity(data: Buffer): string {
  return `sha512-${createHash('sha512').update(data).digest('base64')}`;
}

export interface MockVersion {
  readonly version: string;
  readonly publishedDaysAgo: number;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
  /** Publish evidence that pnpm's trustPolicy reads. */
  readonly trust?: 'trusted-publisher' | 'provenance' | 'none';
}

export interface MockPackage {
  readonly name: string;
  readonly versions: readonly MockVersion[];
}

export interface BuiltPackage {
  readonly packument: Record<string, unknown>;
  readonly tarballs: ReadonlyMap<string, Buffer>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The URL path of a version's tarball. Scoped names keep their slash. */
export function tarballPath(name: string, version: string): string {
  const base = name.split('/').pop() ?? name;
  return `/${name}/-/${base}-${version}.tgz`;
}

/** Builds a full (non-abbreviated) packument and the tarballs it points to. */
export function buildPackage(pkg: MockPackage, origin: string, now: Date): BuiltPackage {
  const versions: Record<string, unknown> = {};
  const time: Record<string, string> = {};
  const tarballs = new Map<string, Buffer>();
  let created = now.getTime();
  let modified = 0;
  let latest = '';
  for (const entry of pkg.versions) {
    const manifest = {
      name: pkg.name,
      version: entry.version,
      ...(entry.dependencies === undefined ? {} : { dependencies: entry.dependencies }),
      ...(entry.scripts === undefined ? {} : { scripts: entry.scripts }),
    };
    const data = createTarball({
      'package.json': `${JSON.stringify(manifest, null, 2)}\n`,
      'index.js': 'module.exports = 1;\n',
    });
    const path = tarballPath(pkg.name, entry.version);
    tarballs.set(path, data);
    const published = now.getTime() - entry.publishedDaysAgo * DAY_MS;
    created = Math.min(created, published);
    modified = Math.max(modified, published);
    time[entry.version] = new Date(published).toISOString();
    latest = entry.version;

    const trust = entry.trust ?? 'none';
    const attestations =
      trust === 'none'
        ? {}
        : {
            attestations: {
              url: `${origin}/-/npm/v1/attestations/${pkg.name}@${entry.version}`,
              provenance: { predicateType: 'https://slsa.dev/provenance/v1' },
            },
          };
    const publisher =
      trust === 'trusted-publisher'
        ? { name: 'mock-publisher', trustedPublisher: { id: 'github', oidcConfigId: 'mock' } }
        : { name: 'mock-publisher' };
    versions[entry.version] = {
      ...manifest,
      _npmUser: publisher,
      dist: {
        tarball: `${origin}${path}`,
        integrity: integrity(data),
        shasum: createHash('sha1').update(data).digest('hex'),
        ...attestations,
      },
    };
  }
  time['created'] = new Date(created).toISOString();
  time['modified'] = new Date(modified).toISOString();
  return {
    packument: { name: pkg.name, 'dist-tags': { latest }, versions, time },
    tarballs,
  };
}
