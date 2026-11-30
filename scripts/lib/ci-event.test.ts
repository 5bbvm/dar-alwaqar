import { describe, expect, it } from 'vitest';
import {
  parseCommitMessages,
  pullRequestMessage,
  pullRequestRange,
  pushedRevisions,
} from './ci-event.ts';

const sha = (digit: string): string => digit.repeat(40);
const nullSha = sha('0');

describe('pullRequestMessage', () => {
  it('joins the title and the trimmed body like a squash commit', () => {
    const event = { pull_request: { title: 'fix: x', body: '\r\nWhy.\r\n\r\nRefs: T0.2\r\n' } };
    expect(pullRequestMessage(event)).toBe('fix: x\n\nWhy.\n\nRefs: T0.2');
  });

  it('uses the title alone when the body is empty or null', () => {
    expect(pullRequestMessage({ pull_request: { title: 'fix: x', body: null } })).toBe('fix: x');
    expect(pullRequestMessage({ pull_request: { title: 'fix: x', body: '  ' } })).toBe('fix: x');
    expect(pullRequestMessage({ pull_request: { title: 'fix: x' } })).toBe('fix: x');
  });

  it.each([
    ['no payload', null],
    ['an array', []],
    ['no pull request', { push: {} }],
    ['a non-string title', { pull_request: { title: 1 } }],
    ['a non-string body', { pull_request: { title: 'x', body: 2 } }],
  ])('rejects %s', (_label, event) => {
    expect(pullRequestMessage(event)).toBeUndefined();
  });
});

describe('pullRequestRange', () => {
  it('returns base..head', () => {
    const event = { pull_request: { base: { sha: sha('a') }, head: { sha: sha('b') } } };
    expect(pullRequestRange(event)).toBe(`${sha('a')}..${sha('b')}`);
  });

  it.each([
    ['no pull request', {}],
    ['a missing head', { pull_request: { base: { sha: sha('a') } } }],
    ['a numeric sha', { pull_request: { base: { sha: 1 }, head: { sha: sha('b') } } }],
    ['an injected sha', { pull_request: { base: { sha: '$(id)' }, head: { sha: sha('b') } } }],
  ])('rejects %s', (_label, event) => {
    expect(pullRequestRange(event)).toBeUndefined();
  });
});

describe('pushedRevisions', () => {
  it('selects before..after for an existing branch', () => {
    expect(pushedRevisions({ before: sha('a'), after: sha('b') })).toEqual([
      `${sha('a')}..${sha('b')}`,
    ]);
  });

  it('selects all history of after for a new branch', () => {
    expect(pushedRevisions({ before: nullSha, after: sha('b') })).toEqual([sha('b')]);
  });

  it.each([
    ['no payload', undefined],
    ['a deleted branch', { before: sha('a'), after: nullSha }],
    ['a malformed sha', { before: 'main', after: sha('b') }],
    ['missing fields', { before: sha('a') }],
  ])('rejects %s', (_label, event) => {
    expect(pushedRevisions(event)).toBeUndefined();
  });
});

describe('parseCommitMessages', () => {
  it('splits sha and message pairs', () => {
    const log = `${sha('a')}\u0000fix: a\n\nRefs: T0.2\n\u0000\n${sha('b')}\u0000docs: b\n\u0000\n`;
    expect(parseCommitMessages(log)).toEqual([
      { sha: sha('a'), message: 'fix: a\n\nRefs: T0.2\n' },
      { sha: sha('b'), message: 'docs: b\n' },
    ]);
  });

  it('returns nothing for empty output', () => {
    expect(parseCommitMessages('')).toEqual([]);
  });
});
