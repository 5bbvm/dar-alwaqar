// Files that would change how wrangler or pnpm behave next to a Cloudflare token must never be
// committed (T0.8a plan §2, S10, D-105): a `.env` could redirect the token with
// CLOUDFLARE_API_BASE_URL, a `.pnpmfile.cjs` runs code during an install even with --ignore-scripts,
// and a second wrangler config or a `.wrangler/` folder could change what is deployed. Checked by
// `pnpm hygiene` over every tracked or new (not ignored) file.

const RULES: readonly { readonly pattern: RegExp; readonly rule: string }[] = [
  { pattern: /(?:^|\/)\.env(?:\.[^/]*)?$/, rule: 'an .env file' },
  { pattern: /(?:^|\/)\.dev\.vars(?:\.[^/]*)?$/, rule: 'a .dev.vars file' },
  { pattern: /(?:^|\/)\.wrangler\//, rule: 'a .wrangler/ folder' },
  { pattern: /(?:^|\/)\.pnpmfile\.c?js$/, rule: 'a pnpmfile' },
  { pattern: /(?:^|\/)\.npmrc$/, rule: 'an .npmrc' },
  { pattern: /(?:^|\/)wrangler(?:\.[^/]+)?\.(?:jsonc?|toml)$/, rule: 'a wrangler configuration' },
];

/** The example of the local overrides (README, D-058) and the two Workers' configurations (D-108). */
const ALLOWED = new Set([
  'apps/api/.dev.vars.example',
  'apps/api/wrangler.jsonc',
  'apps/api/wrangler.jobs.jsonc',
]);

export interface TrackedConfigFinding {
  readonly file: string;
  readonly rule: string;
}

export function trackedConfigFindings(files: readonly string[]): TrackedConfigFinding[] {
  const findings: TrackedConfigFinding[] = [];
  for (const file of files) {
    if (ALLOWED.has(file)) continue;
    const match = RULES.find(({ pattern }) => pattern.test(file));
    if (match !== undefined) findings.push({ file, rule: match.rule });
  }
  return findings;
}
