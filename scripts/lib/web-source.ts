// Source rules for the web app (D-091, D-100), checked by `pnpm hygiene`:
// - no emoji anywhere in the UI: every icon is an SVG from the one icon set (D-091);
// - no physical left/right styling: RTL is the native direction, so only logical properties and
//   utilities are used (T0.7 design §3);
// - no Arabic text in code outside a catalogue (strings.ts), so all wording is checked and reviewed
//   in one kind of place (D-117). Known limit: a line of JSX text or of a template that itself
//   starts with "//" or "*" reads as a comment.

export interface SourceFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly text: string;
}

/**
 * Emoji: pictographs, flag letters, skin-tone modifiers, the keycap mark and the emoji variation
 * selector. © and ™ are pictographs too and are refused as well; the Arabic UI never needs them.
 */
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u20E3\uFE0F]/u;
/** An emoji written as an escape in code: a code point escape (1F000 and up) or a surrogate pair. */
const EMOJI_ESCAPE = /\\u\{1F[0-9A-Fa-f]{3}\}|\\u[dD]83[c-eC-E]/;

/** Tailwind utilities that name a physical side; their logical forms are ms/me/ps/pe/start/end. */
const PHYSICAL_UTILITY = new RegExp(
  [
    '(?:^|[\\s"\'`:{!])-?(?:',
    // Utilities that always take a value: ml-2, left-0, scroll-mr-4, ml-(--gap).
    '(?:ml|mr|pl|pr|left|right|scroll-m[lr]|scroll-p[lr]|mask-[lr])-[\\w[.(]',
    '|',
    // Utilities complete on their own, or with a value: border-l, rounded-tr-lg, text-right.
    '(?:border-[lr]|rounded-(?:[lr]|tl|tr|bl|br)|float-(?:left|right)|clear-(?:left|right)',
    '|text-(?:left|right)|origin-(?:left|right|(?:top|bottom)-(?:left|right))',
    '|(?:bg|object)-(?:left|right|(?:left|right)-(?:top|bottom)|(?:top|bottom)-(?:left|right))',
    '|bg-(?:linear|gradient)-to-(?:[lr]|[tb][lr]))(?=[\\s"\'`}\\]!]|-|$)',
    ')',
  ].join(''),
);

/**
 * CSS declarations that name a physical side, in the property name or in a position value. Custom
 * properties (`--gap-left`) are names, not sides. The `inset` shorthand is not caught.
 */
const PHYSICAL_CSS =
  /(?:^|[\s;{])(?!--)[a-z-]*\b(?:left|right)\b[a-z-]*\s*:(?!:)|(?:text-align|float|clear|background-position|transform-origin|object-position)\s*:[^;]*\b(?:left|right)\b/;

/** React inline styles that name a physical side. */
const PHYSICAL_STYLE =
  /\b(?:margin|padding|border|scrollMargin|scrollPadding)(?:Left|Right)\b|\bborder(?:Top|Bottom)(?:Left|Right)\w*|(?:^|[{,])\s*(?:left|right)\s*:|\b(?:textAlign|float|cssFloat|transformOrigin|backgroundPosition|objectPosition)\s*:\s*['"`][^'"`]*\b(?:left|right)\b/;

/** Arabic script in code, or an escape that writes a letter (the digit escapes are format.ts's). */
const ARABIC = /\p{Script=Arabic}|\\u\{?0*6[2-5][0-9a-f]/iu;
/** A line that is wholly a comment: a block comment that ends on it may be followed by code. */
const COMMENT_LINE = /^\s*(?:\/\/|\*(?!\/)|\/\*(?!.*\*\/))/;
/** Quoted strings are kept, so a "//" or a "/*" inside one never hides the text around it. */
const STRING_OR_COMMENT =
  /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|\/\*.*?\*\/|(?:^|\s)\/\/.*$|^(?!.*\/\*).*?\*\//g;
const withoutComments = (text: string): string =>
  text.replace(STRING_OR_COMMENT, (_match, quoted: string | undefined) => quoted ?? '');
const CATALOGUE = /\/strings\.ts$/;

const CSS_COMMENT = /\/\*.*?\*\//g;

export function checkWebSource(file: string, source: string): SourceFinding[] {
  const findings: SourceFinding[] = [];
  const isCss = file.endsWith('.css');
  const isCode = /\.tsx?$/.test(file);
  const add = (line: number, rule: string, text: string): void => {
    findings.push({ file, line, rule, text });
  };
  source.split('\n').forEach((text, index) => {
    const line = index + 1;
    if (EMOJI.test(text) || (isCode && EMOJI_ESCAPE.test(text))) {
      add(line, 'no emoji in the UI: use an icon (D-091)', text);
    }
    if (isCss) {
      const code = text.replace(CSS_COMMENT, '');
      if (PHYSICAL_CSS.test(code)) {
        add(line, 'use a logical CSS property, not left/right (D-100)', text);
      }
      if (/@apply\b/.test(code) && PHYSICAL_UTILITY.test(code)) {
        add(line, 'use a logical utility (ms/me/ps/pe/start/end) (D-100)', text);
      }
    }
    if (
      isCode &&
      !CATALOGUE.test(file) &&
      !COMMENT_LINE.test(text) &&
      ARABIC.test(withoutComments(text))
    ) {
      add(line, 'put the text in a strings.ts catalogue (D-117)', text);
    }
    if (isCode && PHYSICAL_UTILITY.test(text)) {
      add(line, 'use a logical utility (ms/me/ps/pe/start/end) (D-100)', text);
    }
    if (isCode && PHYSICAL_STYLE.test(text)) {
      add(line, 'use a logical style property (marginInlineStart, insetInlineEnd…) (D-100)', text);
    }
  });
  return findings;
}

export const formatSourceFinding = (finding: SourceFinding): string =>
  `${finding.file}:${finding.line}: ${finding.rule}\n  ${finding.text.trim()}`;
