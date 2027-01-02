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

/**
 * Writes of `mfa_state` that could set a phase other than `active` or `recovering` (T0.5b R5 S1).
 * Every UPDATE must set `phase` only to one of those quoted literals, and every INSERT must name one
 * of them literally; a phase taken from a bound value is an offence. Returns each offending template.
 */
export function mfaPhaseWriteOffences(source: string): { text: string; index: number }[] {
  const allowed = /^'(?:active|recovering)'/;
  return extractSqlTemplates(source).filter(({ text }) => {
    const update = /(?<!\bDO\s+)\bUPDATE(?:\s+OR\s+\w+)?\s+mfa_state\b/i.test(text);
    const insert = /\bINSERT(?:\s+OR\s+\w+)?\s+INTO\s+mfa_state\b/i.test(text);
    if (!update && !insert) return false;
    if (update) {
      const assignments = [...text.matchAll(/\bphase\s*=\s*/gi)].map((match) =>
        text.slice((match.index ?? 0) + match[0].length),
      );
      // The SET clause is the first assignment; later ones may be WHERE conditions, which read.
      const set = text.split(/\bWHERE\b/i)[0] ?? '';
      const sets = [...set.matchAll(/\bphase\s*=\s*/gi)].map((match) =>
        set.slice((match.index ?? 0) + match[0].length),
      );
      return assignments.length > 0 && sets.some((rest) => !allowed.test(rest));
    }
    // The inserted row itself must carry the literal: a literal only in the DO UPDATE clause would
    // let the INSERT bind any phase.
    const inserted = text.split(/\bON\s+CONFLICT\b/i)[0] ?? '';
    if (!/'(?:active|recovering)'/.test(inserted) || /'awaiting_first_enrolment'/.test(text))
      return true;
    // An upsert's DO UPDATE clause is a write too: it may set the phase only to a literal.
    const upsert = /\bDO\s+UPDATE\s+SET\b/i.exec(text);
    if (upsert === null) return false;
    const clause = text.slice(upsert.index + upsert[0].length).split(/\bWHERE\b/i)[0] ?? '';
    return [...clause.matchAll(/\bphase\s*=\s*/gi)].some(
      (match) => !allowed.test(clause.slice((match.index ?? 0) + match[0].length)),
    );
  });
}

/**
 * Every table a source file's SQL writes, with the template's index: INSERT (with any `OR <action>`),
 * UPDATE (likewise, but not an upsert's `DO UPDATE`) and DELETE, with or without a schema prefix or
 * quotes. A target that is not a known table name is still returned, so a caller can fail closed.
 */
export function tableWrites(source: string): { table: string; index: number }[] {
  const writes: { table: string; index: number }[] = [];
  const write =
    /\b(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|DELETE\s+FROM|(?<!\bDO\s+)UPDATE(?:\s+OR\s+\w+)?)\s+(?:["`[]?\w+["`\]]?\s*\.\s*)?["`[]?(\w+)/gi;
  for (const { text, index } of extractSqlTemplates(source)) {
    for (const match of text.matchAll(write)) {
      writes.push({ table: (match[1] ?? '').toLowerCase(), index });
    }
  }
  return writes;
}

/**
 * The one file allowed to write a table (T0.5b S6), or null for a table this rule does not cover.
 * Another module adds to a batch only through statements the owner builds and exports.
 */
export function tableOwner(table: string): string | null {
  if (table.startsWith('mfa_')) return 'modules/mfa/repository.ts';
  if (['sessions', 'accounts', 'account_roles'].includes(table)) {
    return 'modules/accounts/repository.ts';
  }
  if (['audit_log', 'audit_notice_marks'].includes(table)) return 'modules/audit/repository.ts';
  if (['people', 'students'].includes(table)) return 'modules/people/repository.ts';
  if (['guardianships', 'enrollments'].includes(table)) return 'modules/enrollment/repository.ts';
  if (['sections', 'section_schedule', 'section_teachers'].includes(table)) {
    return 'modules/sections/repository.ts';
  }
  if (['center_closures', 'class_sessions'].includes(table))
    return 'modules/calendar/repository.ts';
  if (table === 'attendance') return 'modules/attendance/repository.ts';
  if (['evaluations', 'assignments'].includes(table)) return 'modules/evaluation/repository.ts';
  if (table.startsWith('push_')) return 'modules/push/repository.ts';
  if (table === 'notifications') return 'modules/notifications/repository.ts';
  if (table === 'center_settings') return 'modules/settings/repository.ts';
  return null;
}
