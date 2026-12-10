import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  appNames,
  buildNameTable,
  FAMILY,
  FontError,
  NAME_IDS,
  readNames,
  readNameTable,
  readWoff2Tables,
  renameFont,
  WOFF2_TAGS,
} from './font-names.ts';

const FONTS = new URL('../../src/ui/fonts/', import.meta.url);
const read = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(name, FONTS))));
const inflate = (data: Uint8Array) => new Uint8Array(brotliDecompressSync(data));
const namesOf = (file: string) => {
  const name = readWoff2Tables(read(file), inflate).find((table) => table.tag === 'name');
  if (name === undefined) throw new Error('no name table');
  return readNameTable(name.data);
};

describe('the committed app font (D-101 item 2)', () => {
  const files = [
    ['waqar-arabic-400.woff2', 'Regular'],
    ['waqar-arabic-600.woff2', 'SemiBold'],
  ] as const;

  it.each(files)('%s holds only the kept and renamed name fields', (file, style) => {
    const names = namesOf(file);
    expect([...names.keys()]).toEqual([...NAME_IDS]);
    expect(names.get(0)).toMatch(/^Copyright \d{4} IBM Corp\./);
    expect(names.get(4)).toBe(`${FAMILY} ${style}`);
    expect(names.get(6)).toBe(`WaqarArabic-${style}`);
    expect(names.get(13)).toContain('SIL Open Font License, Version 1.1');
  });

  it.each(files)('%s never uses the Reserved Font Name', (file) => {
    for (const [id, text] of namesOf(file)) expect(text, `name ${id}`).not.toMatch(/plex/i);
  });

  it.each(files)('%s stays within the ~30 KB per-weight budget (D-091)', (file) => {
    expect(read(file).length).toBeLessThanOrEqual(30 * 1024);
  });

  it('ships the full OFL text, with the copyright notice, beside the files', () => {
    const licence = readFileSync(fileURLToPath(new URL('OFL.txt', FONTS)), 'utf8');
    expect(licence).toContain('Copyright © 2017 IBM Corp.');
    expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
    expect(licence).toContain('PERMISSION & CONDITIONS');
  });
});

/** A minimal sfnt with a head table and the given names, or with exactly the given tables. */
function sfnt(
  names: ReadonlyMap<number, string>,
  tables: readonly (readonly [string, Uint8Array])[] = [
    ['head', new Uint8Array(54)],
    ['name', buildNameTable(names)],
  ],
): Uint8Array {
  const size =
    12 + 16 * tables.length + tables.reduce((n, [, d]) => n + Math.ceil(d.length / 4) * 4, 0);
  const font = new Uint8Array(size);
  const view = new DataView(font.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  let offset = 12 + 16 * tables.length;
  for (const [index, [tag, data]] of tables.entries()) {
    const entry = 12 + index * 16;
    for (let c = 0; c < 4; c += 1) font[entry + c] = tag.charCodeAt(c);
    view.setUint32(entry + 8, offset);
    view.setUint32(entry + 12, data.length);
    font.set(data, offset);
    offset += Math.ceil(data.length / 4) * 4;
  }
  return font;
}

const ORIGINAL = new Map([
  [0, 'Copyright 2019 Example Corp.'],
  [1, 'Original Family'],
  [5, 'Version 1.0'],
  [9, 'A Designer Field'],
  [13, 'Licence text'],
  [14, 'https://example.test/licence'],
]);

describe('renameFont', () => {
  it('replaces the names, dropping every field that is not kept', () => {
    const renamed = renameFont(sfnt(ORIGINAL), 'SemiBold');
    expect(Object.fromEntries(readNames(renamed))).toEqual({
      0: 'Copyright 2019 Example Corp.',
      1: 'Waqar Arabic SemiBold',
      2: 'Regular',
      3: 'Version 1.0;WaqarArabic-SemiBold',
      4: 'Waqar Arabic SemiBold',
      5: 'Version 1.0',
      6: 'WaqarArabic-SemiBold',
      13: 'Licence text',
      14: 'https://example.test/licence',
    });
  });

  it('writes valid checksums: every table sums to its entry and the font to the magic value', () => {
    const font = renameFont(sfnt(ORIGINAL), 'Regular');
    const view = new DataView(font.buffer);
    const sum = (start: number, length: number) => {
      let total = 0;
      for (let at = start; at < start + Math.ceil(length / 4) * 4; at += 4) {
        total = (total + view.getUint32(at)) >>> 0;
      }
      return total;
    };
    const count = view.getUint16(4);
    expect(view.getUint16(6)).toBe(32); // searchRange for two tables
    for (let index = 0; index < count; index += 1) {
      const entry = 12 + index * 16;
      const tag = String.fromCharCode(...font.subarray(entry, entry + 4));
      const offset = view.getUint32(entry + 8);
      const length = view.getUint32(entry + 12);
      const stored = view.getUint32(entry + 4);
      if (tag === 'head') {
        const adjustment = view.getUint32(offset + 8);
        expect((sum(offset, length) - adjustment) >>> 0).toBe(stored);
      } else {
        expect(sum(offset, length)).toBe(stored);
      }
    }
    expect(sum(0, font.length)).toBe(0xb1b0afba);
  });

  it('refuses an original without a kept field, or a malformed font', () => {
    const missing = new Map(ORIGINAL);
    missing.delete(13);
    expect(() => appNames(missing, 'Regular')).toThrow(FontError);
    expect(() => renameFont(new Uint8Array(4), 'Regular')).toThrow(FontError);
    expect(() => renameFont(new Uint8Array(16), 'Regular')).toThrow(FontError);
  });
});

describe('malformed sfnt fonts', () => {
  const view = (font: Uint8Array) => new DataView(font.buffer);

  it('refuses a truncated directory and a table out of bounds', () => {
    const font = sfnt(ORIGINAL);
    view(font).setUint16(4, 400);
    expect(() => readNames(font)).toThrow('truncated table directory');
    const shifted = sfnt(ORIGINAL);
    view(shifted).setUint32(12 + 16 + 8, shifted.length);
    expect(() => readNames(shifted)).toThrow('table name is out of bounds');
  });

  it('accepts a CFF-flavoured font and refuses one without a name or head table', () => {
    const cff = sfnt(ORIGINAL);
    view(cff).setUint32(0, 0x4f54544f);
    expect(readNames(cff).get(1)).toBe('Original Family');
    expect(() => readNames(sfnt(ORIGINAL, [['head', new Uint8Array(54)]]))).toThrow(
      'no name table',
    );
    expect(() =>
      renameFont(sfnt(ORIGINAL, [['name', buildNameTable(ORIGINAL)]]), 'Regular'),
    ).toThrow('no head table');
    const shortHead = sfnt(ORIGINAL, [
      ['head', new Uint8Array(8)],
      ['name', buildNameTable(ORIGINAL)],
    ]);
    expect(() => renameFont(shortHead, 'Regular')).toThrow('head table is too short');
  });
});

describe('readNameTable', () => {
  /** A name table with one record per [platform, encoding, language, id, length, offset]. */
  const table = (records: readonly (readonly number[])[], storage: Uint8Array) => {
    const start = 6 + records.length * 12;
    const data = new Uint8Array(start + storage.length);
    const view = new DataView(data.buffer);
    view.setUint16(2, records.length);
    view.setUint16(4, start);
    for (const [index, record] of records.entries()) {
      for (const [field, value] of record.entries())
        view.setUint16(6 + index * 12 + field * 2, value);
    }
    data.set(storage, start);
    return data;
  };
  const AB = new Uint8Array([0, 65, 0, 66]);

  it('reads only Windows Unicode English records', () => {
    const records = [
      [1, 0, 0, 1, 4, 0],
      [3, 0, 0x409, 2, 4, 0],
      [3, 1, 0x40c, 3, 4, 0],
      [3, 1, 0x409, 4, 4, 0],
    ];
    expect(Object.fromEntries(readNameTable(table(records, AB)))).toEqual({ 4: 'AB' });
  });

  it('refuses a record that points outside the table', () => {
    expect(() => readNameTable(table([[3, 1, 0x409, 1, 8, 0]], AB))).toThrow(
      'name 1 is out of bounds',
    );
  });

  it('refuses a truncated header, record list or storage offset', () => {
    expect(() => readNameTable(new Uint8Array(4))).toThrow('truncated name table');
    const cut = table([[3, 1, 0x409, 1, 4, 0]], AB).slice(0, 10);
    expect(() => readNameTable(cut)).toThrow('truncated name records');
    const far = table([], AB);
    new DataView(far.buffer).setUint16(4, 0xffff);
    expect(() => readNameTable(far)).toThrow('name storage is out of bounds');
  });
});

describe('readWoff2Tables', () => {
  /** A WOFF2 file: the header, then the directory bytes, then `stream` as the compressed data. */
  const woff2 = (directory: readonly number[], count: number, stream = new Uint8Array(0)) => {
    const font = new Uint8Array(48 + directory.length + stream.length);
    const view = new DataView(font.buffer);
    view.setUint32(0, 0x774f4632);
    view.setUint16(12, count);
    view.setUint32(20, stream.length);
    font.set(directory, 48);
    font.set(stream, 48 + directory.length);
    return font;
  };
  const identity = (data: Uint8Array) => data;

  it('knows the 63 tags of the specification', () => {
    expect(WOFF2_TAGS).toHaveLength(63);
    expect(WOFF2_TAGS[8]).toBe('cvt ');
    expect(WOFF2_TAGS[62]).toBe('Sill');
  });

  it('reads arbitrary tags, multi-byte lengths and transformed tables', () => {
    // "abcd" of 130 bytes (UIntBase128 0x81 0x02), then hmtx transformed (version 1) to 2 bytes.
    const stream = new Uint8Array(132).fill(7);
    const font = woff2([63, 97, 98, 99, 100, 0x81, 0x02, 0x40 | 3, 50, 2], 2, stream);
    const tables = readWoff2Tables(font, identity);
    expect(tables.map(({ tag, data }) => [tag, data.length])).toEqual([
      ['abcd', 130],
      ['hmtx', 2],
    ]);
  });

  it('refuses malformed files', () => {
    expect(() => readWoff2Tables(new Uint8Array(64), identity)).toThrow('not a WOFF2 font');
    expect(() => readWoff2Tables(woff2([5], 1), identity)).toThrow('truncated table directory');
    expect(() => readWoff2Tables(woff2([5, 0x80, 1], 1), identity)).toThrow('bad UIntBase128');
    expect(() => readWoff2Tables(woff2([5, 0xff, 0xff, 0xff, 0xff, 0xff], 1), identity)).toThrow(
      'bad UIntBase128',
    );
    // Five bytes that end the number but exceed 2^32 - 1.
    expect(() => readWoff2Tables(woff2([5, 0x9f, 0xff, 0xff, 0xff, 0x7f], 1), identity)).toThrow(
      'bad UIntBase128',
    );
    const short = woff2([5, 10], 1, new Uint8Array(4));
    expect(() => readWoff2Tables(short, identity)).toThrow('table name is out of bounds');
    const cut = woff2([5, 4], 1, new Uint8Array(4)).slice(0, -1);
    expect(() => readWoff2Tables(cut, identity)).toThrow('truncated font data');
  });
});
