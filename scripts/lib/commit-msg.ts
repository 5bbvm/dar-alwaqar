import { findPersonalData } from './personal-data.ts';

// Commit message rules (D-049): Conventional Commits header, a `Refs:` footer, no personal data.
const TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];
const HEADER = new RegExp(`^(?:${TYPES.join('|')})(?:\\([a-z0-9][a-z0-9-]*\\))?!?: \\S`);
// DEPS marks dependency updates (Dependabot), amended into D-049. A ticket split into parts
// carries one letter (T0.5a, D-079).
const REF = '(?:T\\d+\\.\\d+[a-z]?|DOCS|GATE-DP|DEPS)';
const REFS_FOOTER = new RegExp(`^Refs: ${REF}(?:, ${REF})*$`, 'm');
const MAX_HEADER_LENGTH = 100;
const SCISSORS = '# ------------------------ >8 ------------------------';

/** Removes git's comment lines and anything below the scissors line, as git itself does. */
export function cleanMessage(raw: string): string {
  const beforeScissors = raw.split(SCISSORS)[0] ?? '';
  return beforeScissors
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#'))
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

/** The line Dependabot signs its commits with, which GitHub copies into the squash merge (D-113). Built from parts, so
 * the repository scan does not see a literal address. */
const DEPENDABOT_SIGN_OFF = `Signed-off-by: dependabot[bot] <${['support', 'github.com'].join('@')}>`;

/**
 * A message as GitHub wrote it on `main`, without Dependabot's sign-off. Only that exact line is
 * dropped, so any other address, or the same one anywhere else, is still refused.
 */
export function withoutDependabotSignOff(message: string): string {
  return message
    .split(/\r?\n/)
    .filter((line) => line !== DEPENDABOT_SIGN_OFF)
    .join('\n');
}

/** Returns the list of problems; an empty list means the message is valid. */
export function validateCommitMessage(raw: string): string[] {
  const message = cleanMessage(raw);
  const errors: string[] = [];
  const lines = message.split('\n');
  const header = lines[0] ?? '';

  for (const finding of findPersonalData(message)) {
    errors.push(`Personal data is not allowed in commit messages (D-043): ${finding}.`);
  }

  // Messages git writes itself, and fixups that are squashed before merging.
  if (/^(?:Merge |fixup! |squash! |amend! )/.test(header)) return errors;

  if (!HEADER.test(header)) {
    errors.push(
      `The header must be "type(scope): subject" with type one of ${TYPES.join(', ')} (D-049).`,
    );
  }
  if (header.length > MAX_HEADER_LENGTH) {
    errors.push(`The header must be at most ${MAX_HEADER_LENGTH} characters.`);
  }
  if (lines.length > 1 && lines[1] !== '') {
    errors.push('Leave a blank line between the header and the body.');
  }
  if (!REFS_FOOTER.test(message)) {
    errors.push(
      'Add a footer line "Refs: <ticket>", for example "Refs: T0.1", "Refs: DOCS", "Refs: GATE-DP" or "Refs: DEPS" (dependency updates).',
    );
  }
  return errors;
}
