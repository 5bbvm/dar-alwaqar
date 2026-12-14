// The audit of one screen (T0.7 plan P4.2, D-063): axe at WCAG 2.2 AA, and every visible
// interactive control at least 44×44 CSS pixels (axe itself checks only 24×24). axe is injected into
// the page, so only audit contexts use this, with the CSP bypassed (S5); the clean context of
// csp.spec.ts proves the policy.
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
export const MIN_TARGET = 44;

export interface Finding {
  readonly rule: string;
  readonly targets: string[];
}

/** axe's WCAG 2.2 AA violations on the page as it is now. */
export async function axeViolations(page: Page): Promise<Finding[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async (tags) => {
    const axe = (window as unknown as { axe: AxeApi }).axe;
    const result = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return result.violations.map((violation) => ({
      rule: `${violation.id}: ${violation.help}`,
      targets: violation.nodes.map((node) => node.target.join(' ')),
    }));
  }, WCAG_TAGS);
}

interface AxeApi {
  run(
    context: Document,
    options: unknown,
  ): Promise<{ violations: { id: string; help: string; nodes: { target: string[] }[] }[] }>;
}

/** Visible controls smaller than 44×44 (D-063), described by tag, name and size. */
export function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((min) => {
    const selector = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      'summary',
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');
    return [...document.querySelectorAll<HTMLElement>(selector)].flatMap((element) => {
      // A dialog's focus guards: visually hidden, aria-hidden spans that only send Tab back into
      // the dialog (Base UI's FocusGuard). Nobody taps them, so they are not targets.
      if (
        element.hasAttribute('data-base-ui-focus-guard') &&
        element.getAttribute('aria-hidden') === 'true'
      ) {
        return [];
      }
      // A checkbox or radio inside its own label: a tap anywhere on the label toggles it, so the
      // label is the target (T0.7b, D-103). Only a label that contains the input and labels it:
      // a wrapping label pointed at another control toggles that one instead (P4 review).
      const wrapper =
        element instanceof HTMLInputElement &&
        (element.type === 'checkbox' || element.type === 'radio')
          ? (Array.from(element.labels ?? []).find(
              (label) => label.contains(element) && label.control === element,
            ) ?? null)
          : null;
      const box = (wrapper ?? element).getBoundingClientRect();
      const style = getComputedStyle(element);
      const visible =
        box.width > 0 &&
        box.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none';
      if (!visible || (box.width >= min && box.height >= min)) return [];
      const name = element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '';
      return [
        `${element.tagName.toLowerCase()} "${name}" ${Math.round(box.width)}×${Math.round(box.height)}`,
      ];
    });
  }, MIN_TARGET);
}

/** True when the page scrolls sideways (WCAG 1.4.10 reflow, checked at 320 CSS pixels). */
export function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}
