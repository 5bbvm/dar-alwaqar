// Parity (T0.8a plan §3.2 step 4, D-105): the token jobs read the deploy target with their own
// strict JSONC reader (scripts/deploy/lib/target.ts, Node built-ins only), never with wrangler.
// This test proves the two readings agree on the real wrangler.jsonc, for both environments. The
// reader runs as its own process (`read-target.ts --json`), so no import crosses the two folders.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { unstable_readConfig } from 'wrangler';

const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url));
const CONFIG = fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url));

interface Target {
  readonly name: string;
  readonly workersDev: boolean;
  readonly previewUrls: boolean;
  readonly routeCount: number;
  readonly appOrigin: string;
  readonly serviceMode: string;
  readonly requiredSecrets: readonly string[];
}

const ours = JSON.parse(
  execFileSync(process.execPath, ['scripts/deploy/read-target.ts', '--json'], {
    cwd: REPOSITORY,
    encoding: 'utf8',
  }),
) as Record<'staging' | 'production', Target>;

describe("the deploy reader agrees with wrangler's", () => {
  it.each(['staging', 'production'] as const)('%s', (environment) => {
    const theirs = unstable_readConfig(
      { config: CONFIG, env: environment },
      { hideWarnings: true },
    );
    const target = ours[environment];
    expect(target.name).toBe(theirs.name);
    expect(target.workersDev).toBe(theirs.workers_dev);
    expect(target.previewUrls).toBe(theirs.preview_urls);
    expect(target.routeCount).toBe(theirs.routes?.length ?? 0);
    expect(theirs.route).toBeUndefined();
    expect(target.appOrigin).toBe(theirs.vars['APP_ORIGIN']);
    expect(target.serviceMode).toBe(theirs.vars['SERVICE_MODE']);
    expect(target.requiredSecrets).toEqual(theirs.secrets?.required);
  });
});
