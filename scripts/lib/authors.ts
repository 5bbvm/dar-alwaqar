// Commit identity (D-051): only the maintainer's GitHub noreply address may author or commit.
export const ALLOWED_COMMIT_EMAILS: readonly string[] = [
  '140017066+5bbvm@users.noreply.github.com',
];

/** Returns the distinct emails that are not allowed. */
export function disallowedEmails(emails: readonly string[]): string[] {
  const offending = emails
    .map((email) => email.trim())
    .filter((email) => email !== '' && !ALLOWED_COMMIT_EMAILS.includes(email));
  return [...new Set(offending)];
}
