// Collects what the browser itself reports when the page breaks its security policy: a CSP or
// Trusted Types violation is written to the console, and an uncaught error surfaces as a page error.
// Nothing is injected into the page, so the context stays clean (T0.7 plan S5).
import type { Page } from '@playwright/test';

const POLICY = /Content Security Policy|Trusted ?Type|TrustedScript|TrustedHTML|Refused to/i;

export function watchViolations(page: Page): string[] {
  const found: string[] = [];
  page.on('console', (message) => {
    if (POLICY.test(message.text())) found.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    found.push(`page error: ${error.message}`);
  });
  return found;
}
