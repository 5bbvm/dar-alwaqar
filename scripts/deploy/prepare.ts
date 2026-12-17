// Build job only (no secret): assembles the deploy artifact from the dry-run bundle and the web build,
// and writes its manifest (T0.8a plan §3.2 step 1).
// Usage: node scripts/deploy/prepare.ts <staging|production> <bundle dir> <jobs bundle dir> <artifact dir>
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  artifactProblems,
  buildManifest,
  fileSha256,
  JOBS_ENTRY,
  JOBS_FOLDER,
  listArtifact,
  MANIFEST_FILE,
  migrationNames,
} from './lib/artifact.ts';
import { main, requireEnv, UsageError } from './lib/cli.ts';
import { readJobsTarget } from './lib/jobs-target.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

await main(() => {
  const [environment = '', bundle = '', jobsBundle = '', artifact = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment) || bundle === '' || jobsBundle === '' || artifact === '') {
    throw new UsageError(
      'usage: prepare.ts <staging|production> <bundle dir> <jobs bundle dir> <artifact dir>',
    );
  }
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), environment);
  readJobsTarget(readFileSync('apps/api/wrangler.jobs.jsonc', 'utf8'), environment, target);
  mkdirSync(artifact);
  mkdirSync(join(artifact, JOBS_FOLDER));
  cpSync(join(jobsBundle, 'jobs.js'), join(artifact, JOBS_ENTRY));
  const wasm = readdirSync(bundle).filter((name) => name.endsWith('.wasm'));
  for (const name of ['index.js', ...wasm]) cpSync(join(bundle, name), join(artifact, name));
  cpSync('apps/web/dist', join(artifact, 'dist'), { recursive: true, verbatimSymlinks: true });
  writeFileSync(
    join(artifact, MANIFEST_FILE),
    buildManifest({
      environment,
      commit: requireEnv(process.env, 'GITHUB_SHA'),
      migrations: migrationNames(readdirSync('apps/api/migrations')),
      indexSha256: fileSha256('apps/web/dist/index.html'),
    }),
  );
  const problems = artifactProblems(listArtifact(artifact));
  if (problems.length > 0) throw new Error(`the artifact is malformed: ${problems.join('; ')}`);
  process.stdout.write(`Artifact ready for ${target.name} (reachable: ${target.reachable}).\n`);
});
