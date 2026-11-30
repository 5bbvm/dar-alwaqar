import { describe, expect, it } from 'vitest';
import { ALLOWED_COMMIT_EMAILS, disallowedEmails } from './authors.ts';

describe('disallowedEmails', () => {
  const allowed = ALLOWED_COMMIT_EMAILS[0] ?? '';

  it('accepts the maintainer noreply address and ignores blank lines', () => {
    expect(disallowedEmails([allowed, ` ${allowed} `, ''])).toEqual([]);
  });

  it('reports each other address once', () => {
    const other = `someone${'@'}mail.test-domain.com`;
    expect(disallowedEmails([allowed, other, other])).toEqual([other]);
  });
});
