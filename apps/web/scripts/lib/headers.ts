// Reads a Cloudflare `_headers` file and computes the headers a path receives (T0.7 plan R5), with
// the documented rules: every rule whose pattern matches applies, in file order; a repeated header
// is joined with a comma; "! Name" removes a header that an earlier rule set; "#" starts a comment.

export type HeaderOp =
  | { readonly kind: 'set'; readonly name: string; readonly value: string }
  | { readonly kind: 'remove'; readonly name: string };

export interface HeaderRule {
  readonly pattern: string;
  readonly ops: readonly HeaderOp[];
}

export class HeadersFileError extends Error {}

/** Parses the file. A header line before any pattern, or a malformed line, is an error. */
export function parseHeadersFile(text: string): HeaderRule[] {
  const rules: { pattern: string; ops: HeaderOp[] }[] = [];
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/\r$/, '');
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      if (!trimmed.startsWith('/')) throw new HeadersFileError(`line ${index + 1}: not a path`);
      rules.push({ pattern: trimmed, ops: [] });
      continue;
    }
    const rule = rules.at(-1);
    if (rule === undefined) throw new HeadersFileError(`line ${index + 1}: header before a path`);
    if (trimmed.startsWith('!')) {
      rule.ops.push({ kind: 'remove', name: trimmed.slice(1).trim().toLowerCase() });
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon <= 0) throw new HeadersFileError(`line ${index + 1}: not a header`);
    rule.ops.push({
      kind: 'set',
      name: trimmed.slice(0, colon).trim().toLowerCase(),
      value: trimmed.slice(colon + 1).trim(),
    });
  }
  return rules;
}

/** A `*` matches any characters, slashes included; everything else is literal. */
export function patternMatches(pattern: string, path: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`).test(path);
}

/** The headers `path` receives, by lower-case name. */
export function effectiveHeaders(rules: readonly HeaderRule[], path: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, path)) continue;
    for (const op of rule.ops) {
      if (op.kind === 'remove') {
        headers.delete(op.name);
      } else {
        const previous = headers.get(op.name);
        headers.set(op.name, previous === undefined ? op.value : `${previous}, ${op.value}`);
      }
    }
  }
  return headers;
}

/** A Content-Security-Policy as directive name → its source list. */
export function parseCsp(policy: string): Map<string, readonly string[]> {
  const directives = new Map<string, readonly string[]>();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    if (directives.has(name)) throw new HeadersFileError(`CSP repeats ${name}`);
    directives.set(name, sources);
  }
  return directives;
}
