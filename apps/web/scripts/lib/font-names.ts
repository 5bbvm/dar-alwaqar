// Renames the app font's subset (D-101 item 2). The OFL makes a subset a Modified Version, which may
// not use the Reserved Font Name, so the family becomes "Waqar Arabic". The name table keeps IBM's
// copyright notice (which names no individual), the version and the licence fields; the designer,
// trademark and URL fields are dropped, since the repository may not hold names of individuals.
// Works on an uncompressed font (sfnt); the caller compresses it to WOFF2 afterwards.

export const FAMILY = 'Waqar Arabic';
export const POSTSCRIPT_FAMILY = 'WaqarArabic';

/** The name IDs copied from the original: copyright, version, licence and licence URL. */
export const KEPT_NAME_IDS = [0, 5, 13, 14] as const;
/** Every name ID the renamed font holds. */
export const NAME_IDS = [0, 1, 2, 3, 4, 5, 6, 13, 14] as const;

export class FontError extends Error {}

const WINDOWS = 3;
const UNICODE_BMP = 1;
const EN_US = 0x409;

export interface Table {
  readonly tag: string;
  readonly data: Uint8Array;
}

export function readSfntTables(font: Uint8Array): {
  readonly flavor: number;
  readonly tables: Table[];
} {
  if (font.length < 12) throw new FontError('not a font');
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const flavor = view.getUint32(0);
  if (flavor !== 0x00010000 && flavor !== 0x4f54544f) throw new FontError('not an sfnt font');
  const count = view.getUint16(4);
  if (12 + count * 16 > font.length) throw new FontError('truncated table directory');
  const tables: Table[] = [];
  for (let index = 0; index < count; index += 1) {
    const entry = 12 + index * 16;
    const tag = String.fromCharCode(...font.subarray(entry, entry + 4));
    const offset = view.getUint32(entry + 8);
    const length = view.getUint32(entry + 12);
    if (offset + length > font.length) throw new FontError(`table ${tag} is out of bounds`);
    tables.push({ tag, data: font.slice(offset, offset + length) });
  }
  return { flavor, tables };
}

function checksum(data: Uint8Array): number {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4);
  padded.set(data);
  const view = new DataView(padded.buffer);
  let sum = 0;
  for (let offset = 0; offset < padded.length; offset += 4) {
    sum = (sum + view.getUint32(offset)) >>> 0;
  }
  return sum;
}

/** Writes an sfnt with the tables sorted by tag, 4-byte aligned, with correct checksums. */
function writeTables(flavor: number, input: readonly Table[]): Uint8Array {
  const tables = [...input].sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const count = tables.length;
  const headerLength = 12 + count * 16;
  let size = headerLength;
  for (const table of tables) size += Math.ceil(table.data.length / 4) * 4;
  const font = new Uint8Array(size);
  const view = new DataView(font.buffer);
  const power = 2 ** Math.floor(Math.log2(count));
  view.setUint32(0, flavor);
  view.setUint16(4, count);
  view.setUint16(6, power * 16);
  view.setUint16(8, Math.log2(power));
  view.setUint16(10, count * 16 - power * 16);
  let offset = headerLength;
  let headOffset = -1;
  for (const [index, table] of tables.entries()) {
    const data = new Uint8Array(table.data);
    if (table.tag === 'head') {
      if (data.length < 12) throw new FontError('head table is too short');
      new DataView(data.buffer).setUint32(8, 0); // checkSumAdjustment is computed below
      headOffset = offset;
    }
    const entry = 12 + index * 16;
    for (let char = 0; char < 4; char += 1) font[entry + char] = table.tag.charCodeAt(char);
    view.setUint32(entry + 4, checksum(data));
    view.setUint32(entry + 8, offset);
    view.setUint32(entry + 12, data.length);
    font.set(data, offset);
    offset += Math.ceil(data.length / 4) * 4;
  }
  if (headOffset < 0) throw new FontError('no head table');
  view.setUint32(headOffset + 8, (0xb1b0afba - checksum(font)) >>> 0);
  return font;
}

/** The Windows Unicode English names of an sfnt font, by name ID. */
export function readNames(font: Uint8Array): Map<number, string> {
  const name = readSfntTables(font).tables.find((table) => table.tag === 'name');
  if (name === undefined) throw new FontError('no name table');
  return readNameTable(name.data);
}

// WOFF2 (W3C WOFF2 §5): the known-tag table, in flag-index order.
export const WOFF2_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp ' +
  'hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL ' +
  'SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx ' +
  'opbd prop trak Zapf Silf Glat Gloc Feat Sill'
)
  .split(' ')
  .map((tag) => tag.replace('_', ' '));

/**
 * The tables of a WOFF2 font as stored: transformed tables (glyf, loca, hmtx) keep their
 * transformed bytes, which is enough to read the others, such as `name`.
 */
export function readWoff2Tables(
  font: Uint8Array,
  inflate: (data: Uint8Array) => Uint8Array,
): Table[] {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  if (font.length < 48 || view.getUint32(0) !== 0x774f4632) throw new FontError('not a WOFF2 font');
  const count = view.getUint16(12);
  const compressedLength = view.getUint32(20);
  let offset = 48;
  const byte = (): number => {
    if (offset >= font.length) throw new FontError('truncated table directory');
    return font[offset++] as number;
  };
  const base128 = (): number => {
    let value = 0;
    for (let index = 0; index < 5; index += 1) {
      const next = byte();
      if (index === 0 && next === 0x80) throw new FontError('bad UIntBase128');
      value = value * 128 + (next & 0x7f);
      if (value > 0xffffffff) throw new FontError('bad UIntBase128');
      if ((next & 0x80) === 0) return value;
    }
    throw new FontError('bad UIntBase128');
  };
  const entries: { tag: string; length: number }[] = [];
  for (let index = 0; index < count; index += 1) {
    const flags = byte();
    const known = flags & 0x3f;
    // Indexes 0-62 are all known tags (a test checks the list's length); 63 means "tag follows".
    const tag =
      known === 63
        ? String.fromCharCode(byte(), byte(), byte(), byte())
        : (WOFF2_TAGS[known] as string);
    const version = flags >> 6;
    const original = base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    entries.push({ tag, length: transformed ? base128() : original });
  }
  if (offset + compressedLength > font.length) throw new FontError('truncated font data');
  const stream = inflate(font.subarray(offset, offset + compressedLength));
  let position = 0;
  return entries.map(({ tag, length }) => {
    if (position + length > stream.length) throw new FontError(`table ${tag} is out of bounds`);
    const data = stream.slice(position, position + length);
    position += length;
    return { tag, data };
  });
}

/** The Windows Unicode English names in a `name` table, by name ID. */
export function readNameTable(table: Uint8Array): Map<number, string> {
  if (table.length < 6) throw new FontError('truncated name table');
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const storage = view.getUint16(4);
  if (6 + count * 12 > table.length) throw new FontError('truncated name records');
  if (storage > table.length) throw new FontError('name storage is out of bounds');
  const names = new Map<number, string>();
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12;
    if (view.getUint16(record) !== WINDOWS) continue;
    if (view.getUint16(record + 2) !== UNICODE_BMP) continue;
    if (view.getUint16(record + 4) !== EN_US) continue;
    const id = view.getUint16(record + 6);
    const length = view.getUint16(record + 8);
    const start = storage + view.getUint16(record + 10);
    if (start + length > table.length) throw new FontError(`name ${id} is out of bounds`);
    let text = '';
    for (let offset = 0; offset + 1 < length; offset += 2) {
      text += String.fromCharCode(view.getUint16(start + offset));
    }
    names.set(id, text);
  }
  return names;
}

/** A format-0 name table with Windows Unicode English records only, sorted by name ID. */
export function buildNameTable(names: ReadonlyMap<number, string>): Uint8Array {
  const entries = [...names.entries()].sort(([a], [b]) => a - b);
  const strings = entries.map(([, text]) => {
    const bytes = new Uint8Array(text.length * 2);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < text.length; index += 1) {
      view.setUint16(index * 2, text.charCodeAt(index));
    }
    return bytes;
  });
  const storage = 6 + entries.length * 12;
  const table = new Uint8Array(storage + strings.reduce((sum, bytes) => sum + bytes.length, 0));
  const view = new DataView(table.buffer);
  view.setUint16(0, 0);
  view.setUint16(2, entries.length);
  view.setUint16(4, storage);
  let offset = 0;
  for (const [index, [id]] of entries.entries()) {
    const record = 6 + index * 12;
    const bytes = strings[index] as Uint8Array;
    view.setUint16(record, WINDOWS);
    view.setUint16(record + 2, UNICODE_BMP);
    view.setUint16(record + 4, EN_US);
    view.setUint16(record + 6, id);
    view.setUint16(record + 8, bytes.length);
    view.setUint16(record + 10, offset);
    table.set(bytes, storage + offset);
    offset += bytes.length;
  }
  return table;
}

/** The app's names for one weight, keeping the original's copyright, version and licence. */
export function appNames(
  original: ReadonlyMap<number, string>,
  style: 'Regular' | 'SemiBold',
): Map<number, string> {
  const names = new Map<number, string>();
  for (const id of KEPT_NAME_IDS) {
    const text = original.get(id);
    if (text === undefined) throw new FontError(`the original font has no name ${id}`);
    names.set(id, text);
  }
  const version = names.get(5) as string;
  const family = style === 'Regular' ? FAMILY : `${FAMILY} ${style}`;
  names.set(1, family);
  names.set(2, 'Regular');
  names.set(3, `${version};${POSTSCRIPT_FAMILY}-${style}`);
  names.set(4, `${FAMILY} ${style}`);
  names.set(6, `${POSTSCRIPT_FAMILY}-${style}`);
  return names;
}

/** Replaces the font's name table with the app's names for `style`. */
export function renameFont(font: Uint8Array, style: 'Regular' | 'SemiBold'): Uint8Array {
  const { flavor, tables } = readSfntTables(font);
  const names = appNames(readNames(font), style);
  const data = buildNameTable(names);
  return writeTables(
    flavor,
    tables.map((table) => (table.tag === 'name' ? { tag: 'name', data } : table)),
  );
}
