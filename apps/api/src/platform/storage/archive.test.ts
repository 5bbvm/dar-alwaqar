// The archive in workerd (T2.0, D-130). The operator's own reader takes it apart in
// scripts/lib/backup-file.test.ts; here: its size, its headers, and that a broken file never looks whole.
import { describe, expect, it, vi } from 'vitest';
import { archiveSize, streamArchive } from './archive.ts';

const file = (name: string, text: string, size = text.length) => ({
  name,
  size,
  open: async () => new Blob([text]).stream() as ReadableStream,
});
const AT = Date.UTC(2027, 0, 1);

describe('streamArchive', () => {
  it('writes each file after its header, filled up to whole blocks, with the size it promised', async () => {
    const files = [
      file('manifest.json', '{}'),
      file('part-0001.age', 'x'.repeat(512)),
      file('e', ''),
    ];
    const response = new Response(streamArchive(files, AT, () => {}));
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.length).toBe(archiveSize(files.map(({ size }) => size)));
    expect(bytes.length).toBe(512 * (2 + 2 + 1 + 2));
    const text = new TextDecoder().decode(bytes);
    expect(text.slice(0, 13)).toBe('manifest.json');
    expect(text.slice(124, 136)).toBe('00000000002\0');
    expect(text.slice(257, 265)).toBe('ustar\u000000');
    expect(text.slice(512, 514)).toBe('{}');
    expect(text.slice(1024, 1037)).toBe('part-0001.age');
    // The checksum: the header's bytes, its own field counted as spaces.
    const head = bytes.slice(0, 512);
    const sum = Number.parseInt(text.slice(148, 154), 8);
    head.fill(0x20, 148, 156);
    expect(sum).toBe(head.reduce((total, byte) => total + byte, 0));
  });

  it.each([
    [
      'a file that cannot be opened',
      { ...file('b', 'yy'), open: () => Promise.reject(new TypeError()) },
    ],
    ['a file longer than it said', file('b', 'y'.repeat(2_000), 2)],
  ])('breaks off at %s, and says so', async (_label, broken) => {
    const failures: unknown[] = [];
    const stream = streamArchive([file('a', 'x'), broken], AT, (error) => failures.push(error));
    await expect(new Response(stream).arrayBuffer()).rejects.toThrow();
    await vi.waitFor(() => expect(failures).toHaveLength(1));
  });

  it('never ends as if whole when a file was shorter than it said', async () => {
    const stream = streamArchive([file('b', 'y', 2)], AT, () => {});
    await expect(new Response(stream).arrayBuffer()).rejects.toThrow();
  });

  it.each(['', 'a/b', 'أ', 'x'.repeat(101)])('refuses the name %j', async (name) => {
    const stream = streamArchive([file(name, 'x')], AT, () => {});
    await expect(new Response(stream).arrayBuffer()).rejects.toThrow();
  });

  it('tells when the reader goes away, and opens no further file', async () => {
    const failures: unknown[] = [];
    let opened = false;
    const second = {
      ...file('b', 'y'),
      open: async () => {
        opened = true;
        return new Blob(['y']).stream() as ReadableStream;
      },
    };
    const stream = streamArchive([file('a', 'x'.repeat(100_000)), second], AT, (error) =>
      failures.push(error),
    );
    await stream.cancel(new Error('gone'));
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(opened).toBe(false);
  });
});
