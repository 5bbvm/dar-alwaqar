// Patterns for personal data that must never be committed (D-043). Kept in step with .gitleaks.toml,
// which applies the same rules to file contents; these apply them to commit messages.

export const JORDAN_MOBILE = /(?:(?:\+|\b00)962[\s-]?|\b0)7[789][\s-]?\d{3}[\s-]?\d{4}\b/g;
export const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;

const ALLOWED_EMAILS = [
  /@example\.(?:com|org|net)$/,
  /^\d+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$/,
  /^git@github\.com$/,
  /^noreply@anthropic\.com$/,
  /^noreply@github\.com$/,
];

/** Returns human-readable findings; an empty list means none was found. Values are redacted. */
export function findPersonalData(text: string): string[] {
  const findings: string[] = [];
  for (const match of text.matchAll(JORDAN_MOBILE)) {
    findings.push(`phone number (${redact(match[0])})`);
  }
  for (const match of text.matchAll(EMAIL)) {
    if (!ALLOWED_EMAILS.some((allowed) => allowed.test(match[0]))) {
      findings.push(`email address (${redact(match[0])})`);
    }
  }
  return findings;
}

function redact(value: string): string {
  return `${value.slice(0, 2)}…`;
}
