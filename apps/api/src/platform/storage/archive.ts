// Several stored objects as one file (T2.0, D-130): an uncompressed tar archive (ustar), streamed, so the
// Worker holds none of it. The size is known before the first byte.

export interface ArchiveFile {
  /** Up to 100 plain ASCII characters, without a folder. */
  readonly name: string;
  readonly size: number;
  /** Called when the file's turn comes, so one object is open at a time. */
  readonly open: () => Promise<ReadableStream>;
}

const BLOCK = 512;
const padded = (size: number): number => Math.ceil(size / BLOCK) * BLOCK;

/** The archive's size: a block before each file, the file filled up to whole blocks, two at the end. */
export const archiveSize = (sizes: readonly number[]): number =>
  sizes.reduce((sum, size) => sum + BLOCK + padded(size), 2 * BLOCK);

function header({ name, size }: ArchiveFile, modifiedAt: number): Uint8Array {
  if (!/^[\w.-]{1,100}$/.test(name) || !Number.isSafeInteger(size) || size < 0 || size >= 8 ** 11) {
    throw new RangeError('A file does not fit the archive.');
  }
  const block = new Uint8Array(BLOCK);
  const write = (at: number, text: string) =>
    new TextEncoder().encodeInto(text, block.subarray(at));
  const octal = (value: number, length: number) => value.toString(8).padStart(length, '0');
  write(0, name);
  write(100, octal(0o600, 7));
  write(108, octal(0, 7));
  write(116, octal(0, 7));
  write(124, octal(size, 11));
  write(136, octal(Math.floor(modifiedAt / 1000), 11));
  // The checksum counts its own field as spaces.
  write(148, ' '.repeat(8));
  write(156, '0');
  write(257, 'ustar\u000000');
  write(
    148,
    `${octal(
      block.reduce((sum, byte) => sum + byte, 0),
      6,
    )}\0`,
  );
  return block;
}

/** workerd's: gives the response its Content-Length, and refuses another number of bytes. */
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/**
 * Streams the archive. If a file cannot be read, or has another size, the stream breaks off with an error
 * and never ends as if it were whole; `onFailure` then hears of it, as when the reader goes away.
 * Only a file shorter than it said breaks the stream without a word to `onFailure`: the caller compares sizes.
 */
export function streamArchive(
  files: readonly ArchiveFile[],
  modifiedAt: number,
  onFailure: (error: unknown) => void,
): ReadableStream<Uint8Array> {
  const { readable, writable } = new FixedLengthStream(archiveSize(files.map(({ size }) => size)));
  const write = async (bytes: Uint8Array): Promise<void> => {
    const writer = writable.getWriter();
    try {
      await writer.write(bytes);
    } finally {
      writer.releaseLock();
    }
  };
  const pump = async (): Promise<void> => {
    for (const file of files) {
      await write(header(file, modifiedAt));
      const body = await file.open();
      await body.pipeTo(writable, { preventClose: true });
      const rest = padded(file.size) - file.size;
      if (rest > 0) await write(new Uint8Array(rest));
    }
    await write(new Uint8Array(2 * BLOCK));
    await writable.close();
  };
  pump().catch(async (error: unknown) => {
    onFailure(error);
    await writable.abort(error).catch(() => {});
  });
  return readable;
}
