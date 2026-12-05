// Source scans over the SQL written with the `sql` tag (D-086, D-087, R3). Pure and Node-compatible:
// the `*.node.test.ts` files feed it the source files. It finds the text of every sql`...` template,
// ignoring the `${...}` expressions inside, so a comment, a string or an identifier elsewhere in the
// code cannot trip a rule and a rule cannot be dodged by hiding SQL in a comment.

/**
 * The literal text of every sql`...` template in a source file, with each `${...}` expression removed
 * (a nested sql`...` inside an expression is found as a template of its own). Returns each text with
 * the index where it starts.
 */
export function extractSqlTemplates(source: string): { text: string; index: number }[] {
  const found: { text: string; index: number }[] = [];
  const opener = /\bsql`/g;
  for (let match = opener.exec(source); match !== null; match = opener.exec(source)) {
    let position = match.index + match[0].length;
    let text = '';
    let closed = false;
    while (position < source.length) {
      const char = source[position];
      if (char === '\\') {
        text += source.slice(position, position + 2);
        position += 2;
        continue;
      }
      if (char === '`') {
        closed = true;
        break;
      }
      if (char === '$' && source[position + 1] === '{') {
        let depth = 1;
        position += 2;
        while (position < source.length && depth > 0) {
          if (source[position] === '{') depth += 1;
          else if (source[position] === '}') depth -= 1;
          position += 1;
        }
        text += ' ';
        continue;
      }
      text += char;
      position += 1;
    }
    if (!closed) throw new Error(`An unterminated sql template at offset ${match.index}.`);
    found.push({ text, index: match.index });
  }
  return found;
}

/** Statements the application must never issue: schema changes, PRAGMAs and REPLACE (R3). */
const FORBIDDEN = /\b(?:DROP|ALTER|PRAGMA)\b|\bREPLACE\s+INTO\b|\bOR\s+REPLACE\b/i;

/** The forbidden keyword a SQL text contains, or null. Whole words only: `replace(` is fine. */
export function forbiddenSql(text: string): string | null {
  return FORBIDDEN.exec(text)?.[0] ?? null;
}

/** Where `account_roles` is written in a source file: the keyword and the index. */
export function accountRoleWrites(source: string): { statement: string; index: number }[] {
  const writes: { statement: string; index: number }[] = [];
  for (const { text, index } of extractSqlTemplates(source)) {
    const write = /\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE)\s+account_roles\b/i.exec(text);
    if (write !== null) writes.push({ statement: write[0].replaceAll(/\s+/g, ' '), index });
  }
  return writes;
}

/**
 * The repository member (a 4-space-indented `name:` or `name(` line) that contains `index`, with its
 * full text up to the next member.
 */
export function enclosingMember(
  source: string,
  index: number,
): { name: string; text: string } | null {
  const members = [...source.matchAll(/^ {4}(?:async )?(\w+)\s*[(:<]/gm)];
  const starts = members.map((member) => ({ name: member[1] ?? '', at: member.index }));
  const current = starts.filter((start) => start.at <= index).at(-1);
  if (current === undefined) return null;
  const next = starts.find((start) => start.at > current.at);
  return { name: current.name, text: source.slice(current.at, next?.at ?? source.length) };
}
