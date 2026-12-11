// The code points kept in the app font (D-100): basic Latin (digits, punctuation, the few Latin
// words in the copy such as browser names), the no-break space, the guillemets, the multiplication sign, the
// standard Arabic letters, diacritics and punctuation (not the letters added for other languages,
// Quranic annotation marks or Arabic-Indic digits: the UI uses Western digits, D-013), the joiners
// and direction marks, dashes, quotes and the ellipsis.
// Arabic presentation forms are not needed: shaping uses the font's GSUB tables.
export const SUBSET_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0020, 0x007e],
  [0x00a0, 0x00a0],
  [0x00ab, 0x00ab],
  [0x00bb, 0x00bb],
  [0x00d7, 0x00d7],
  [0x060c, 0x060c],
  [0x061b, 0x061b],
  [0x061f, 0x061f],
  [0x0621, 0x063a],
  [0x0640, 0x0652],
  [0x066a, 0x066c],
  [0x0670, 0x0670],
  [0x200c, 0x200f],
  [0x2010, 0x2014],
  [0x2018, 0x201d],
  [0x2026, 0x2026],
  [0x2066, 0x2069],
];

export function subsetText(ranges: ReadonlyArray<readonly [number, number]>): string {
  let text = '';
  for (const [start, end] of ranges) {
    if (end < start) throw new Error(`Invalid range ${start}-${end}`);
    for (let code = start; code <= end; code += 1) text += String.fromCodePoint(code);
  }
  return text;
}
