// Source rules for the web app (D-091, D-100), checked by `pnpm hygiene`:
// - no emoji anywhere in the UI: every icon is an SVG from the one icon set (D-091);
// - no physical left/right styling: RTL is the native direction, so only logical properties and
//   utilities are used (T0.7 design §3).

export interface SourceFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly text: string;
}

const EMOJI = /\p{Extended_Pictographic}/u;

/** Tailwind utilities that name a physical side; their logical forms are ms/me/ps/pe/start/end. */
const PHYSICAL_UTILITY = new RegExp(
  [
    '(?:^|[\\s"\'`:{])-?(?:',
    // Utilities that always take a value: ml-2, left-0, scroll-mr-4.
    '(?:ml|mr|pl|pr|left|right|scroll-m[lr]|scroll-p[lr])-[\\w[.]',
    '|',
    // Utilities complete on their own, or with a value: border-l, rounded-tr-lg, text-right.
    '(?:border-[lr]|rounded-(?:[lr]|tl|tr|bl|br)|float-(?:left|right)|clear-(?:left|right)|text-(?:left|right))(?=[\\s"\'`}\\]]|-|$)',
    ')',
  ].join(''),
);

/** CSS declarations that name a physical side. */
const PHYSICAL_CSS =
  /(?:^|[\s;{])(?:(?:margin|padding|border|inset|scroll-margin|scroll-padding)-(?:left|right)|left|right)\s*:|(?:text-align|float|clear)\s*:\s*(?:left|right)\b/;

export function checkWebSource(file: string, source: string): SourceFinding[] {
  const findings: SourceFinding[] = [];
  const isCss = file.endsWith('.css');
  const isCode = /\.tsx?$/.test(file);
  source.split('\n').forEach((text, index) => {
    const line = index + 1;
    if (EMOJI.test(text)) {
      findings.push({ file, line, rule: 'no emoji in the UI: use an icon (D-091)', text });
    }
    if (isCss && PHYSICAL_CSS.test(text.replace(/\/\*.*?\*\//g, ''))) {
      findings.push({
        file,
        line,
        rule: 'use a logical CSS property, not left/right (D-100)',
        text,
      });
    }
    if (isCode && PHYSICAL_UTILITY.test(text)) {
      findings.push({
        file,
        line,
        rule: 'use a logical utility (ms/me/ps/pe/start/end) (D-100)',
        text,
      });
    }
  });
  return findings;
}

export const formatSourceFinding = (finding: SourceFinding): string =>
  `${finding.file}:${finding.line}: ${finding.rule}\n  ${finding.text.trim()}`;
