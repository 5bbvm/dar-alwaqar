// Token job: checks the downloaded artifact before anything uses it (T0.8a plan §3.2 step 3).
// Usage: node scripts/deploy/verify-artifact.ts <staging|production> <artifact dir>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  artifactProblems,
  fileSha256,
  listArtifact,
  MANIFEST_FILE,
  manifestProblems,
  migrationNames,
  parseManifest,
} from './lib/artifact.ts';
import { main, requireEnv, UsageError } from './lib/cli.ts';
import { isDeployEnvironment } from './lib/target.ts';

await main(() => {
  const [environment = '', artifact = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment) || artifact === '') {
    throw new UsageError('usage: verify-artifact.ts <staging|production> <artifact dir>');
  }
  const problems = artifactProblems(listArtifact(artifact));
  if (problems.length === 0) {
    const manifest = parseManifest(readFileSync(join(artifact, MANIFEST_FILE), 'utf8'));
    problems.push(
      ...manifestProblems(manifest, {
        environment,
        commit: requireEnv(process.env, 'GITHUB_SHA'),
        migrations: migrationNames(readdirSync('apps/api/migrations')),
      }),
    );
    // The smoke check compares the served page with this hash, so it must be the artifact's own.
    if (fileSha256(join(artifact, 'dist', 'index.html')) !== manifest.indexSha256) {
      problems.push("the manifest's index.html hash differs from the artifact's page");
    }
  }
  if (problems.length > 0) throw new Error(`artifact refused: ${problems.join('; ')}`);
  process.stdout.write('Artifact: OK\n');
});
