// The object-store port against R2 as workerd simulates it, and its refusals on a fake bucket.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { createLogger } from '../observability/logger.ts';
import {
  loadObjectReader,
  loadObjectStore,
  requireObjectReader,
  requireObjectStore,
} from './binding.ts';
import { createObjectStore, type R2Like } from './object-store.ts';

const store = requireObjectStore(env, 'ERASURE_LEDGER');

describe('the object store', () => {
  it('writes a key once and never overwrites it', async () => {
    expect(await store.putIfAbsent('once/a', 'first')).toBe(true);
    expect(await store.putIfAbsent('once/a', 'second')).toBe(false);
    expect(await (await env.ERASURE_LEDGER.get('once/a'))?.text()).toBe('first');
  });

  it('writes bytes with their metadata, and a reader streams them back', async () => {
    const bytes = new Uint8Array([0, 255, 7]);
    expect(await store.putIfAbsent('bytes/a', bytes, { sha256: 'x' })).toBe(true);
    const reader = requireObjectReader(env, 'ERASURE_LEDGER');
    expect(await reader.list('bytes/')).toEqual([{ key: 'bytes/a', size: 3 }]);
    const object = await reader.open('bytes/a');
    expect(object).toMatchObject({ size: 3, metadata: { sha256: 'x' } });
    expect(new Uint8Array(await new Response(object?.body).arrayBuffer())).toEqual(bytes);
    expect(await reader.open('bytes/none')).toBeNull();
    expect(reader).not.toHaveProperty('putIfAbsent');
  });

  it('lists every key under the prefix, over several pages', async () => {
    const keys = ['many/0', 'many/1', 'many/2', 'many/3', 'many/4'];
    for (const key of [...keys, 'other/a']) await store.putIfAbsent(key, '');
    let pages = 0;
    const paged = createObjectStore({
      put: async () => null,
      list: (options) => {
        pages += 1;
        return env.ERASURE_LEDGER.list({ ...options, limit: 2 });
      },
    });
    expect(await paged.listKeys('many/')).toEqual(keys);
    expect(pages).toBe(3);
  });

  it('throws rather than returning a part of the keys', async () => {
    const endless: R2Like = {
      put: async () => null,
      list: async () => ({ objects: [], truncated: true, cursor: 'c' }),
    };
    await expect(createObjectStore(endless).listKeys('x')).rejects.toThrow(
      'more keys than one run',
    );
    const broken: R2Like = { ...endless, list: async () => ({ objects: [], truncated: true }) };
    await expect(createObjectStore(broken).listKeys('x')).rejects.toThrow('no cursor');
  });
});

describe('the bucket binding', () => {
  it('is refused when missing or of another kind, and the refusal names only the path', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    for (const value of [undefined, {}, 'S3CRET', { put: () => null }]) {
      expect(() => loadObjectStore({ LEDGER: value }, 'LEDGER', logger)).toThrow(ConfigError);
    }
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('"path":"LEDGER"');
    expect(lines.join()).not.toContain('S3CRET');
    expect(() => requireObjectStore(undefined, 'LEDGER')).toThrow(ConfigError);
    expect(loadObjectStore(env, 'ERASURE_LEDGER', logger)).toBeDefined();
    expect(loadObjectReader(env, 'BACKUPS', logger)).toBeDefined();
  });
});
