import { describe, expect, it } from 'vitest';
import { cleanMessage, validateCommitMessage, withoutDependabotSignOff } from './commit-msg.ts';

const valid = 'feat(api): add health endpoint\n\nShort body.\n\nRefs: T0.3\n';
// Built at runtime so the repository scan does not see literal personal data.
const phone = `07${'9'}${'1234567'}`;
const personalEmail = `someone${'@'}mail.test-domain.com`;

describe('validateCommitMessage', () => {
  it('accepts a conventional header with a Refs footer', () => {
    expect(validateCommitMessage(valid)).toEqual([]);
  });

  it('accepts non-ticket refs, multiple refs, breaking changes and no scope', () => {
    expect(validateCommitMessage('docs: record D-045\n\nRefs: DOCS')).toEqual([]);
    expect(validateCommitMessage('chore!: drop node 25\n\nRefs: T0.1, GATE-DP')).toEqual([]);
    expect(validateCommitMessage('build(deps): bump vite (#12)\n\nRefs: DEPS')).toEqual([]);
  });

  it('accepts a split ticket part and rejects a malformed suffix (D-079)', () => {
    expect(validateCommitMessage('feat(api): add login\n\nRefs: T0.5a')).toEqual([]);
    expect(validateCommitMessage('feat(api): add login\n\nRefs: T0.5b, T0.6')).toEqual([]);
    expect(validateCommitMessage('feat(api): add login\n\nRefs: T0.5ab')).not.toEqual([]);
    expect(validateCommitMessage('feat(api): add login\n\nRefs: T0.5A')).not.toEqual([]);
  });

  it('accepts the co-author trailer and the maintainer noreply address', () => {
    const message = `${valid}\nCo-Authored-By: Claude <noreply${'@'}anthropic.com>\nby 1+u${'@'}users.noreply.github.com`;
    expect(validateCommitMessage(message)).toEqual([]);
  });

  it('rejects an unknown type or a missing colon', () => {
    expect(validateCommitMessage('feature: x\n\nRefs: T0.1')[0]).toMatch(/type\(scope\): subject/);
    expect(validateCommitMessage('fix add x\n\nRefs: T0.1')[0]).toMatch(/type\(scope\): subject/);
  });

  it('rejects a missing or malformed Refs footer', () => {
    expect(validateCommitMessage('fix: x')).toEqual([expect.stringMatching(/Refs: <ticket>/)]);
    expect(validateCommitMessage('fix: x\n\nRefs: ticket 1')).toHaveLength(1);
  });

  it('rejects a long header and a body without a blank line', () => {
    const long = `fix: ${'x'.repeat(100)}\n\nRefs: T0.1`;
    expect(validateCommitMessage(long)).toEqual([expect.stringMatching(/at most 100/)]);
    expect(validateCommitMessage('fix: x\nbody\n\nRefs: T0.1')).toEqual([
      expect.stringMatching(/blank line/),
    ]);
  });

  it('rejects phone numbers and personal email addresses, redacting them', () => {
    const errors = validateCommitMessage(
      `fix: x\n\nCall ${phone} or ${personalEmail}\n\nRefs: T0.1`,
    );
    expect(errors).toHaveLength(2);
    expect(errors.join(' ')).not.toContain(phone);
    expect(errors.join(' ')).not.toContain(personalEmail);
  });

  it('lets git-generated and fixup messages through but still checks personal data', () => {
    expect(validateCommitMessage("Merge branch 'x'")).toEqual([]);
    expect(validateCommitMessage('fixup! fix: x')).toEqual([]);
    expect(validateCommitMessage(`Merge branch 'x' ${phone}`)).toHaveLength(1);
  });

  it('ignores comment lines and everything below the scissors line', () => {
    const raw = `${valid}# Please enter the message\n# ------------------------ >8 ------------------------\ndiff ${phone}`;
    expect(validateCommitMessage(raw)).toEqual([]);
  });
});

describe('withoutDependabotSignOff (D-113)', () => {
  // Built at runtime, like the addresses above.
  const support = `support${'@'}github.com`;
  const signOff = `Signed-off-by: dependabot[bot] <${support}>`;
  const merged = (line: string) => `build(deps): bump a package\n\nRefs: DEPS\n\n${line}`;

  it('lets the message GitHub writes for a Dependabot squash merge pass', () => {
    expect(validateCommitMessage(merged(signOff))).toHaveLength(1);
    expect(validateCommitMessage(withoutDependabotSignOff(merged(signOff)))).toEqual([]);
  });

  it.each([
    `Signed-off-by: someone <${support}>`,
    `Signed-off-by: dependabot[bot] <${personalEmail}>`,
    `${signOff} and more`,
    `See ${support}`,
  ])('still refuses %s', (line) => {
    expect(validateCommitMessage(withoutDependabotSignOff(merged(line)))).toHaveLength(1);
  });
});

describe('cleanMessage', () => {
  it('trims trailing whitespace and normalizes CRLF', () => {
    expect(cleanMessage('fix: x  \r\n\r\nRefs: T0.1\r\n')).toBe('fix: x\n\nRefs: T0.1');
  });
});
