import { describe, expect, it } from 'vitest';
import { FontError } from './font-names.ts';
import { type GlyphOutline, glyphId, glyphOutline, svgPath } from './glyph-path.ts';

/** Big-endian bytes from [bits, value] pairs. */
function bytes(...fields: readonly (readonly [8 | 16 | 32, number])[]): Uint8Array {
  const size = fields.reduce((sum, [bits]) => sum + bits / 8, 0);
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  let at = 0;
  for (const [bits, value] of fields) {
    if (bits === 8) view.setUint8(at, value & 0xff);
    else if (bits === 16) view.setUint16(at, value & 0xffff);
    else view.setUint32(at, value >>> 0);
    at += bits / 8;
  }
  return data;
}
const u16 = (value: number) => [16, value] as const;

/** A format-4 cmap with the given segments: [start, end, delta, rangeOffset], plus glyph IDs. */
function cmap(
  segments: readonly (readonly [number, number, number, number])[],
  glyphs: readonly number[] = [],
  platform: readonly [number, number] = [3, 1],
  format = 4,
): Uint8Array {
  const all = [...segments, [0xffff, 0xffff, 1, 0] as const];
  const n = all.length;
  return bytes(
    u16(0),
    u16(1),
    u16(platform[0]),
    u16(platform[1]),
    [32, 12],
    u16(format),
    u16(0),
    u16(0),
    u16(n * 2),
    u16(0),
    u16(0),
    u16(0),
    ...all.map(([, end]) => u16(end)),
    u16(0),
    ...all.map(([start]) => u16(start)),
    ...all.map(([, , delta]) => u16(delta)),
    ...all.map(([, , , range]) => u16(range)),
    ...glyphs.map(u16),
  );
}
const view = (data: Uint8Array) => new DataView(data.buffer);

describe('glyphId', () => {
  it('maps through idDelta and through the glyph array', () => {
    // Segment 1: 0x41-0x42 by delta 3. Segment 2: 0x648 through the glyph array (offset from
    // its own idRangeOffset word: 2 segments left = 4 bytes, so the array follows directly).
    const table = view(
      cmap(
        [
          [0x41, 0x42, 3, 0],
          [0x648, 0x648, 0, 4],
        ],
        [9],
      ),
    );
    expect(glyphId(table, 0x41)).toBe(0x44);
    expect(glyphId(table, 0x648)).toBe(9);
    expect(glyphId(table, 0x40)).toBe(0);
    expect(glyphId(table, 0x10000 - 2)).toBe(0);
  });

  it('returns 0 for a glyph-array entry of 0', () => {
    expect(glyphId(view(cmap([[0x648, 0x648, 5, 4]], [0])), 0x648)).toBe(0);
  });

  it('refuses a font without a Windows Unicode format-4 cmap', () => {
    expect(() => glyphId(view(cmap([], [], [1, 0])), 0x41)).toThrow('no Windows Unicode cmap');
    expect(() => glyphId(view(cmap([], [], [3, 1], 12)), 0x41)).toThrow('not format 4');
  });

  it('reports a truncated cmap as a font error', () => {
    const cut = view(cmap([], [], [3, 1])).buffer.slice(0, 10);
    expect(() => glyphId(new DataView(cut), 0x41)).toThrow('truncated font data');
    expect(() => glyphId(new DataView(new ArrayBuffer(2)), 0x41)).toThrow(FontError);
  });
});

/** An sfnt with cmap, head, loca and glyf; `glyphs` are the raw glyf records after glyph 0. */
function font(glyphs: readonly Uint8Array[], longLoca = false): Uint8Array {
  const glyf = new Uint8Array(glyphs.reduce((sum, glyph) => sum + glyph.length, 0));
  const offsets = [0, 0];
  for (const glyph of glyphs) {
    glyf.set(glyph, offsets.at(-1) as number);
    offsets.push((offsets.at(-1) as number) + glyph.length);
  }
  const loca = longLoca
    ? bytes(...offsets.map((o) => [32, o] as const))
    : bytes(...offsets.map((o) => u16(o / 2)));
  const head = new Uint8Array(54);
  view(head).setInt16(50, longLoca ? 1 : 0);
  // U+0041 → glyph 1, U+0042 → glyph 2, U+0043 → glyph 0 (no glyph).
  const tables: [string, Uint8Array][] = [
    ['cmap', cmap([[0x41, 0x42, -0x40, 0]])],
    ['glyf', glyf],
    ['head', head],
    ['loca', loca],
  ];
  const size =
    12 + 16 * tables.length + tables.reduce((s, [, d]) => s + Math.ceil(d.length / 4) * 4, 0);
  const out = new Uint8Array(size);
  const v = view(out);
  v.setUint32(0, 0x00010000);
  v.setUint16(4, tables.length);
  let offset = 12 + 16 * tables.length;
  for (const [index, [tag, data]] of tables.entries()) {
    for (let c = 0; c < 4; c += 1) out[12 + index * 16 + c] = tag.charCodeAt(c);
    v.setUint32(12 + index * 16 + 8, offset);
    v.setUint32(12 + index * 16 + 12, data.length);
    out.set(data, offset);
    offset += Math.ceil(data.length / 4) * 4;
  }
  return out;
}

describe('glyphOutline', () => {
  it('decodes flags with repeats, short and long coordinates', () => {
    // Points: 0 (on, x+0, y+0), 1 (on, x +100 short, y same), 2 (off, x -50 short, y +100 long).
    const glyph = bytes(
      u16(1),
      u16(0),
      u16(0),
      u16(100),
      u16(100),
      u16(2),
      u16(0),
      [8, 1 | 16 | 32], // point 0: on, x same, y same
      [8, 1 | 2 | 16 | 32], // point 1: on, x short positive, y same
      [8, 2], // point 2: off, x short negative, y long
      [8, 100],
      [8, 50],
      u16(100),
    );
    const outline = glyphOutline(font([glyph]), 0x41);
    expect(outline.bounds).toEqual({ xMin: 0, yMin: 0, xMax: 100, yMax: 100 });
    expect(outline.contours).toEqual([
      [
        { x: 0, y: 0, onCurve: true },
        { x: 100, y: 0, onCurve: true },
        { x: 50, y: 100, onCurve: false },
      ],
    ]);
  });

  it('reads repeated flags and skips the instructions, with long loca offsets', () => {
    const glyph = bytes(
      u16(1),
      u16(0),
      u16(0),
      u16(10),
      u16(10),
      u16(2),
      u16(1),
      [8, 0xee],
      [8, 1 | 2 | 4 | 16 | 32 | 8],
      [8, 2], // three points: on, x +short, y +short
      [8, 1],
      [8, 2],
      [8, 3],
      [8, 4],
      [8, 5],
      [8, 6],
    );
    const outline = glyphOutline(font([new Uint8Array(4), glyph], true), 0x42);
    expect(outline.contours[0]?.map(({ x, y }) => [x, y])).toEqual([
      [1, 4],
      [3, 9],
      [6, 15],
    ]);
  });

  it('refuses a missing, empty or composite glyph', () => {
    expect(() => glyphOutline(font([new Uint8Array(12)]), 0x43)).toThrow('no glyph for U+43');
    expect(() => glyphOutline(font([new Uint8Array(0)]), 0x41)).toThrow('the glyph is empty');
    const composite = bytes([16, 0xffff], u16(0), u16(0), u16(0), u16(0));
    expect(() => glyphOutline(font([composite]), 0x41)).toThrow('composite');
  });

  it('reports a glyph cut short as a font error', () => {
    // One contour whose end-point list is missing.
    expect(() =>
      glyphOutline(font([bytes([16, 1], u16(0), u16(0), u16(0), u16(0))]), 0x41),
    ).toThrow('truncated font data');
  });

  it('refuses a font without the tables it needs', () => {
    const noTables = bytes([32, 0x00010000], u16(0), u16(0), u16(0), u16(0));
    expect(() => glyphOutline(noTables, 0x41)).toThrow(FontError);
  });
});

describe('svgPath', () => {
  const outline = (...contours: (readonly [number, number, boolean])[][]): GlyphOutline => ({
    contours: contours.map((c) => c.map(([x, y, onCurve]) => ({ x, y, onCurve }))),
    bounds: { xMin: 0, yMin: 0, xMax: 0, yMax: 0 },
  });
  const flip = (p: { x: number; y: number }) => [p.x, -p.y] as const;

  it('draws lines between on-curve points and closes the contour', () => {
    expect(
      svgPath(
        outline([
          [0, 0, true],
          [10, 0, true],
          [10, 10, true],
        ]),
        flip,
      ),
    ).toBe('M0 0L10 0L10 -10L0 0Z');
  });

  it('draws quadratic curves, implying a point between two off-curve points', () => {
    const path = svgPath(
      outline([
        [0, 0, true],
        [10, 0, false],
        [10, 10, false],
        [0, 10, true],
      ]),
      flip,
    );
    expect(path).toBe('M0 0Q10 0 10 -5Q10 -10 0 -10L0 0Z');
  });

  it('starts on the first on-curve point, or between two points when there is none', () => {
    expect(
      svgPath(
        outline([
          [5, 5, false],
          [0, 0, true],
          [9, 0, true],
        ]),
        flip,
      ),
    ).toBe('M0 0L9 0Q5 -5 0 0Z');
    expect(
      svgPath(
        outline([
          [0, 0, false],
          [10, 0, false],
        ]),
        flip,
      ),
    ).toBe('M5 0Q0 0 5 0Q10 0 5 0Z');
  });

  it('skips empty contours', () => {
    expect(svgPath(outline([]), flip)).toBe('');
  });
});
