// Reads one glyph's outline from a TrueType font as an SVG path (T0.7 plan S19): the app icon's
// typographic mark is drawn from the app font's «و», as outlines, so the icon needs no font.
// Covers what that needs: cmap format 4, loca, and simple (not composite) glyf outlines.
import { FontError, readSfntTables } from './font-names.ts';

export interface GlyphOutline {
  /** The path in font units, y pointing up as in the font. */
  readonly contours: readonly (readonly Point[])[];
  readonly bounds: {
    readonly xMin: number;
    readonly yMin: number;
    readonly xMax: number;
    readonly yMax: number;
  };
}

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly onCurve: boolean;
}

function table(tables: ReadonlyMap<string, Uint8Array>, tag: string): DataView {
  const data = tables.get(tag);
  if (data === undefined) throw new FontError(`no ${tag} table`);
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/** Runs a reader, reporting a read past the end of a table as a FontError, not a RangeError. */
function bounded<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError) throw new FontError('truncated font data');
    throw error;
  }
}

/** The glyph ID of `codePoint` from the Windows Unicode BMP (format 4) cmap subtable. */
export function glyphId(cmap: DataView, codePoint: number): number {
  return bounded(() => readGlyphId(cmap, codePoint));
}

function readGlyphId(cmap: DataView, codePoint: number): number {
  const count = cmap.getUint16(2);
  for (let index = 0; index < count; index += 1) {
    const record = 4 + index * 8;
    if (cmap.getUint16(record) !== 3 || cmap.getUint16(record + 2) !== 1) continue;
    const sub = cmap.getUint32(record + 4);
    if (cmap.getUint16(sub) !== 4) throw new FontError('the Unicode cmap is not format 4');
    const segments = cmap.getUint16(sub + 6) / 2;
    const ends = sub + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let segment = 0; segment < segments; segment += 1) {
      if (codePoint > cmap.getUint16(ends + segment * 2)) continue;
      const start = cmap.getUint16(starts + segment * 2);
      if (codePoint < start) return 0;
      const delta = cmap.getUint16(deltas + segment * 2);
      const rangeAt = ranges + segment * 2;
      const range = cmap.getUint16(rangeAt);
      if (range === 0) return (codePoint + delta) & 0xffff;
      const glyph = cmap.getUint16(rangeAt + range + (codePoint - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  }
  throw new FontError('no Windows Unicode cmap');
}

/** The outline of `codePoint` in an sfnt TrueType font. */
export function glyphOutline(font: Uint8Array, codePoint: number): GlyphOutline {
  return bounded(() => readGlyphOutline(font, codePoint));
}

function readGlyphOutline(font: Uint8Array, codePoint: number): GlyphOutline {
  const tables = new Map(readSfntTables(font).tables.map(({ tag, data }) => [tag, data]));
  const id = glyphId(table(tables, 'cmap'), codePoint);
  if (id === 0) throw new FontError(`no glyph for U+${codePoint.toString(16).toUpperCase()}`);
  const long = table(tables, 'head').getInt16(50) === 1;
  const loca = table(tables, 'loca');
  const at = (index: number) => (long ? loca.getUint32(index * 4) : loca.getUint16(index * 2) * 2);
  const glyf = table(tables, 'glyf');
  const start = at(id);
  if (at(id + 1) === start) throw new FontError('the glyph is empty');
  const contourCount = glyf.getInt16(start);
  if (contourCount < 0) throw new FontError('composite glyphs are not supported');
  const bounds = {
    xMin: glyf.getInt16(start + 2),
    yMin: glyf.getInt16(start + 4),
    xMax: glyf.getInt16(start + 6),
    yMax: glyf.getInt16(start + 8),
  };
  const ends: number[] = [];
  for (let index = 0; index < contourCount; index += 1) {
    ends.push(glyf.getUint16(start + 10 + index * 2));
  }
  const pointCount = (ends.at(-1) ?? -1) + 1;
  let offset = start + 10 + contourCount * 2;
  offset += 2 + glyf.getUint16(offset); // the instructions
  const flags: number[] = [];
  while (flags.length < pointCount) {
    const flag = glyf.getUint8(offset++);
    flags.push(flag);
    if (flag & 8) {
      const repeat = glyf.getUint8(offset++);
      for (let count = 0; count < repeat; count += 1) flags.push(flag);
    }
  }
  const coordinates = (short: number, same: number): number[] => {
    const values: number[] = [];
    let value = 0;
    for (const flag of flags) {
      if (flag & short) {
        const step = glyf.getUint8(offset++);
        value += flag & same ? step : -step;
      } else if (!(flag & same)) {
        value += glyf.getInt16(offset);
        offset += 2;
      }
      values.push(value);
    }
    return values;
  };
  const xs = coordinates(2, 16);
  const ys = coordinates(4, 32);
  const contours: Point[][] = [];
  let first = 0;
  for (const end of ends) {
    const contour: Point[] = [];
    for (let index = first; index <= end; index += 1) {
      contour.push({
        x: xs[index] as number,
        y: ys[index] as number,
        onCurve: ((flags[index] as number) & 1) === 1,
      });
    }
    contours.push(contour);
    first = end + 1;
  }
  return { contours, bounds };
}

const mid = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  onCurve: true,
});

/**
 * The SVG path of an outline, mapped by `map` (font units to SVG coordinates). TrueType contours are
 * quadratic: two off-curve points in a row imply an on-curve point halfway between them.
 */
export function svgPath(
  outline: GlyphOutline,
  map: (point: Point) => readonly [number, number],
): string {
  const fmt = (point: Point) =>
    map(point)
      .map((value) => Number(value.toFixed(2)))
      .join(' ');
  const parts: string[] = [];
  for (const contour of outline.contours) {
    if (contour.length === 0) continue;
    const firstOn = contour.findIndex((point) => point.onCurve);
    // Start on an on-curve point; with none, start halfway between the first two points.
    const rotated =
      firstOn >= 0
        ? [...contour.slice(firstOn), ...contour.slice(0, firstOn)]
        : [mid(contour[0] as Point, contour[1] ?? (contour[0] as Point)), ...contour];
    const origin = rotated[0] as Point;
    parts.push(`M${fmt(origin)}`);
    let control: Point | undefined;
    for (const point of [...rotated.slice(1), origin]) {
      if (point.onCurve) {
        parts.push(control === undefined ? `L${fmt(point)}` : `Q${fmt(control)} ${fmt(point)}`);
        control = undefined;
      } else if (control === undefined) {
        control = point;
      } else {
        const implied = mid(control, point);
        parts.push(`Q${fmt(control)} ${fmt(implied)}`);
        control = point;
      }
    }
    parts.push('Z');
  }
  return parts.join('');
}
