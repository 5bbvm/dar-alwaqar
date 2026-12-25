import { describe, expect, it } from 'vitest';
import {
  ALLOWED_COMMIT_EMAILS,
  DEPENDABOT_AUTHOR_EMAIL,
  disallowedEmails,
  identityProblems,
  parseCommitIdentities,
  parseRange,
  WEB_FLOW_COMMITTER_EMAIL,
} from './authors.ts';

const maintainer = ALLOWED_COMMIT_EMAILS[0] ?? '';
const other = `someone${'@'}mail.test-domain.com`;
const sha = (digit: string): string => digit.repeat(40);

describe('disallowedEmails', () => {
  it('accepts the maintainer noreply address and ignores blank lines', () => {
    expect(disallowedEmails([maintainer, ` ${maintainer} `, ''])).toEqual([]);
  });

  it('reports each other address once', () => {
    expect(disallowedEmails([maintainer, other, other])).toEqual([other]);
  });
});

describe('parseCommitIdentities', () => {
  it('reads sha, author and committer separated by the unit separator', () => {
    const log = `${sha('a')}\u001f${maintainer}\u001f${WEB_FLOW_COMMITTER_EMAIL}\n\n`;
    expect(parseCommitIdentities(log)).toEqual([
      { sha: sha('a'), author: maintainer, committer: WEB_FLOW_COMMITTER_EMAIL },
    ]);
  });

  it('tolerates a malformed line without throwing', () => {
    expect(parseCommitIdentities('abc')).toEqual([{ sha: 'abc', author: '', committer: '' }]);
  });
});

describe('identityProblems', () => {
  const onMain = new Set([sha('a')]);

  it('accepts commits authored and committed by the maintainer', () => {
    expect(
      identityProblems([{ sha: sha('b'), author: maintainer, committer: maintainer }], onMain),
    ).toEqual([]);
  });

  it('accepts the web-flow committer on a commit reachable from main (D-052)', () => {
    expect(
      identityProblems(
        [{ sha: sha('a'), author: maintainer, committer: WEB_FLOW_COMMITTER_EMAIL }],
        onMain,
      ),
    ).toEqual([]);
  });

  it('rejects the web-flow committer off main', () => {
    expect(
      identityProblems(
        [{ sha: sha('b'), author: maintainer, committer: WEB_FLOW_COMMITTER_EMAIL }],
        onMain,
      ),
    ).toEqual([`committer ${WEB_FLOW_COMMITTER_EMAIL}`]);
  });

  it('never accepts the web-flow identity as author, even on main', () => {
    expect(
      identityProblems(
        [{ sha: sha('a'), author: WEB_FLOW_COMMITTER_EMAIL, committer: WEB_FLOW_COMMITTER_EMAIL }],
        onMain,
      ),
    ).toEqual([`author ${WEB_FLOW_COMMITTER_EMAIL}`]);
  });

  it('reports other identities once, and empty ones as none', () => {
    const commits = [
      { sha: sha('c'), author: other, committer: other },
      { sha: sha('d'), author: other, committer: '' },
      { sha: sha('e'), author: '', committer: maintainer },
    ];
    expect(identityProblems(commits, onMain)).toEqual([
      `author ${other}`,
      `committer ${other}`,
      'committer (none)',
      'author (none)',
    ]);
  });
});

describe('identityProblems with Dependabot (D-056, D-113)', () => {
  const dependabot = {
    sha: sha('f'),
    author: DEPENDABOT_AUTHOR_EMAIL,
    committer: WEB_FLOW_COMMITTER_EMAIL,
  };

  it('accepts the exact Dependabot pair in a pull request check', () => {
    expect(identityProblems([dependabot], new Set(), { allowDependabot: true })).toEqual([]);
  });

  it('accepts it on main, where GitHub keeps Dependabot as the author of a squash merge', () => {
    expect(identityProblems([dependabot], new Set([sha('f')]))).toEqual([]);
  });

  it('rejects it anywhere else, as in the local check of another branch', () => {
    expect(identityProblems([dependabot], new Set([sha('e')]))).toEqual([
      `author ${DEPENDABOT_AUTHOR_EMAIL}`,
      `committer ${WEB_FLOW_COMMITTER_EMAIL}`,
    ]);
  });

  it('rejects a Dependabot author with any other committer on main', () => {
    const [owner = ''] = ALLOWED_COMMIT_EMAILS;
    const forged = { ...dependabot, committer: owner };
    expect(identityProblems([forged], new Set([sha('f')]))).toEqual([
      `author ${DEPENDABOT_AUTHOR_EMAIL}`,
    ]);
  });

  it('rejects a Dependabot author with any other committer, even when allowed', () => {
    const other = { ...dependabot, committer: DEPENDABOT_AUTHOR_EMAIL };
    expect(identityProblems([other], new Set(), { allowDependabot: true })).toEqual([
      `author ${DEPENDABOT_AUTHOR_EMAIL}`,
      `committer ${DEPENDABOT_AUTHOR_EMAIL}`,
    ]);
  });

  it('still checks the other commits of the same pull request', () => {
    const human = { sha: sha('9'), author: other, committer: other };
    expect(identityProblems([dependabot, human], new Set(), { allowDependabot: true })).toEqual([
      `author ${other}`,
      `committer ${other}`,
    ]);
  });
});

describe('parseRange', () => {
  it('accepts two full SHAs', () => {
    expect(parseRange(`${sha('a')}..${sha('b')}`)).toEqual({ base: sha('a'), head: sha('b') });
  });

  it.each([
    ['short SHAs', 'abc..def'],
    ['a ref name', `main..${sha('b')}`],
    ['three parts', `${sha('a')}..${sha('b')}..${sha('c')}`],
    ['an option', `--all..${sha('b')}`],
    ['empty', ''],
  ])('rejects %s', (_label, value) => {
    expect(parseRange(value)).toBeUndefined();
  });
});
