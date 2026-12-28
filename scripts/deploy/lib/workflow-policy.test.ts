import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { commands, workflowProblems } from './workflow-policy.ts';

const DIR = '.github/workflows';
type Workflow = Record<string, unknown>;
const load = (name: string): Workflow => parse(readFileSync(`${DIR}/${name}`, 'utf8')) as Workflow;

type Job = Record<string, unknown> & { steps: Record<string, unknown>[] };
const jobOf = (workflow: Workflow, name: string): Job =>
  (workflow['jobs'] as Record<string, Job>)[name] as Job;
const stepOf = (job: Job, name: string): Record<string, unknown> => {
  const step = job.steps.find((candidate) => candidate['name'] === name);
  if (step === undefined) throw new Error(`no step ${name}`);
  return step;
};

describe('the repository workflows', () => {
  // Every file GitHub would run, whatever its extension (.yaml workflows run too).
  const files = readdirSync(DIR);

  it('include the deploy workflows', () => {
    expect(files).toEqual(expect.arrayContaining(['ci.yml', 'deploy.yml', 'data.yml']));
  });

  it.each(files)('%s follows the policy', (name) => {
    expect(workflowProblems(`${DIR}/${name}`, load(name))).toEqual([]);
  });

  it('runs no token job on pull requests: every token job in ci.yml requires a push to main', () => {
    const jobs = load('ci.yml')['jobs'] as Record<string, Record<string, unknown>>;
    const tokenJobs = Object.entries(jobs).filter(([, job]) => job['environment'] !== undefined);
    expect(tokenJobs.map(([name]) => name)).toEqual(['deploy-staging', 'staging-smoke']);
    for (const [, job] of tokenJobs) {
      expect(job['if']).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    }
  });
});

describe('the token jobs keep every gate, in order (a golden list)', () => {
  const SETUP = [
    'Check out',
    'Set up pnpm (version from packageManager)',
    'Set up Node.js (version from .node-version)',
    'Install the pinned wrangler only',
    'Prepare an empty working folder and env-file for wrangler',
  ];
  const DETECTIVE = [
    'List the top-level Worker (detective check)',
    'Confirm no top-level Worker exists (D-093)',
  ];
  const ARTIFACT = ['Download the deploy artifact', 'Check the artifact'];
  const DEPLOY = [
    'Count the breached-password list',
    'Judge the breached-password list',
    'Write the Worker secrets file',
    'Deploy the artifact',
    'Deploy the jobs Worker',
    'Remove the secrets file',
    ...DETECTIVE,
  ];
  const CLOSED = [
    'Require the checkout to say closed',
    'Read the latest erasure preview',
    'Require proof that the service is closed',
  ];
  const DATA = [
    'Keep only the migrations up to the chosen one',
    'Apply the migrations',
    'Read the migrations now applied',
    'Confirm the database is at the chosen migration',
    'Run the data fix',
    'Restore to a bookmark',
    'Restore to a time',
    'Record the restore in the job summary',
  ];
  const expected: Record<string, Record<string, { needs: unknown; steps: string[] }>> = {
    'ci.yml': {
      'deploy-staging': {
        needs: 'build-staging',
        steps: [
          ...SETUP,
          ...ARTIFACT,
          'Read the target from the checkout',
          'Require Cloudflare Access when the target is reachable',
          'Apply the migrations',
          ...DEPLOY.flatMap((name) =>
            name === 'Deploy the artifact'
              ? [name, 'Confirm Cloudflare Access still answers after the deploy']
              : [name],
          ),
        ],
      },
      'staging-smoke': {
        needs: 'deploy-staging',
        steps: [
          'Check out',
          'Set up Node.js (version from .node-version)',
          ...ARTIFACT,
          'Run the staging smoke suite',
        ],
      },
    },
    'deploy.yml': {
      'deploy-production': {
        needs: ['verify', 'build-production'],
        steps: [
          ...SETUP,
          ...ARTIFACT,
          'Read the target from the checkout',
          'Read the applied migrations',
          'Refuse while migrations are pending (run data.yml first)',
          ...DEPLOY,
          'Smoke check (health, headers, index.html byte-identical)',
        ],
      },
      'rollback-production': {
        needs: 'verify',
        steps: [
          ...SETUP,
          'Read the target from the checkout',
          'Refuse a rollback while the service is closed',
          'Roll back to the previous version',
          'Smoke check (health and headers)',
        ],
      },
      'staging-proofs': {
        needs: ['verify', 'build-staging'],
        steps: [
          ...SETUP,
          ...ARTIFACT,
          'Attempt a version upload with an invalid origin (proof)',
          'Judge the invalid version (must be refused at startup)',
          ...DETECTIVE,
        ],
      },
    },
    'data.yml': {
      'apply-staging': {
        needs: 'validate',
        steps: [
          ...SETUP,
          'Require Cloudflare Access when the target is reachable',
          ...CLOSED,
          'Take a Time Travel bookmark',
          'Record the bookmark in the job summary',
          ...DATA,
        ],
      },
      'apply-production': {
        needs: 'validate',
        steps: [
          ...SETUP,
          ...CLOSED,
          'Take a Time Travel bookmark',
          'Record the bookmark in the job summary',
          ...DATA,
        ],
      },
    },
  };

  it.each(Object.keys(expected))('%s', (file) => {
    const jobs = load(file)['jobs'] as Record<string, Job>;
    const tokenJobs = Object.fromEntries(
      Object.entries(jobs)
        .filter(([, job]) => job['environment'] !== undefined)
        .map(([name, job]) => [
          name,
          { needs: job['needs'], steps: job.steps.map((s) => s['name'] as string) },
        ]),
    );
    expect(tokenJobs).toEqual(expected[file]);
  });
});

describe('the staging smoke job is fixed as a whole', () => {
  const RULE = 'the staging smoke job differs';
  const problems = (mutate: (workflow: Workflow) => void, file = 'ci.yml'): string => {
    const workflow = structuredClone(load('ci.yml'));
    mutate(workflow);
    return workflowProblems(`${DIR}/${file}`, workflow).join('\n');
  };
  const smoke = (workflow: Workflow): Job => jobOf(workflow, 'staging-smoke');
  const SUITE = 'Run the staging smoke suite';

  it.each<[string, (workflow: Workflow) => void]>([
    ['another runner', (w) => void Object.assign(smoke(w), { 'runs-on': 'self-hosted' })],
    ['no main guard', (w) => void Reflect.deleteProperty(smoke(w), 'if')],
    ['an extra step', (w) => void smoke(w).steps.push({ name: 'x', run: 'pnpm install' })],
    ['a missing artifact check', (w) => void smoke(w).steps.splice(3, 1)],
    ['another command', (w) => void Object.assign(stepOf(smoke(w), SUITE), { run: 'env' })],
    [
      'a Cloudflare secret',
      (w) =>
        void Object.assign(stepOf(smoke(w), SUITE)['env'] as object, {
          CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        }),
    ],
    ['an allowed failure', (w) => void Object.assign(stepOf(smoke(w), SUITE), { if: 'always()' })],
    [
      'the credentials in another job',
      (w) => void Object.assign(jobOf(w, 'check'), { environment: 'staging-smoke' }),
    ],
  ])('refuses %s', (_case, mutate) => {
    expect(problems(mutate)).toContain(RULE);
  });

  it('is allowed in ci.yml only', () => {
    expect(problems(() => {}, 'other.yml')).toContain(RULE);
  });
});

describe('the Access checks keep their exact command', () => {
  const BEFORE = 'Require Cloudflare Access when the target is reachable';
  const AFTER = 'Confirm Cloudflare Access still answers after the deploy';
  it.each([
    ['ci.yml', 'deploy-staging', BEFORE],
    ['ci.yml', 'deploy-staging', AFTER],
    ['data.yml', 'apply-staging', BEFORE],
  ])('%s %s: %s', (file, job, name) => {
    for (const run of [
      'node scripts/deploy/read-target.ts staging',
      'node scripts/deploy/access-check.ts production',
      'node scripts/deploy/access-check.ts staging || true',
    ]) {
      const workflow = structuredClone(load(file));
      stepOf(jobOf(workflow, job), name)['run'] = run;
      expect(workflowProblems(`${DIR}/${file}`, workflow), run).not.toEqual([]);
    }
  });
});

describe('secrets outside the token jobs', () => {
  it.each(['${{ secrets.X }}', '${{ SECRETS.X }}', "${{ Secrets['X'] }}"])(
    'refuses %s',
    (value) => {
      const workflow = structuredClone(load('ci.yml'));
      Object.assign(jobOf(workflow, 'check'), { env: { X: value } });
      expect(workflowProblems(`${DIR}/ci.yml`, workflow).join('\n')).toContain(
        'a job without an environment may not use secrets',
      );
    },
  );
});

describe('workflowProblems refuses each broken rule', () => {
  const FILE = `${DIR}/deploy.yml`;
  const broken = (mutate: (workflow: Workflow) => void): string => {
    const workflow = structuredClone(load('deploy.yml'));
    mutate(workflow);
    return workflowProblems(FILE, workflow).join('\n');
  };
  const deploy = (workflow: Workflow): Job => jobOf(workflow, 'deploy-production');
  const step = (workflow: Workflow, name: string): Record<string, unknown> =>
    stepOf(deploy(workflow), name);
  const env = (workflow: Workflow, name: string): Record<string, string> =>
    step(workflow, name)['env'] as Record<string, string>;
  const jobEnv = (workflow: Workflow): Record<string, string> =>
    deploy(workflow)['env'] as Record<string, string>;
  const DEPLOY = 'Deploy the artifact';
  const CHECK = 'Check the artifact';
  const runOf = (name: string): string =>
    stepOf(jobOf(load('deploy.yml'), 'deploy-production'), name)['run'] as string;
  const setRun = (workflow: Workflow, name: string, run: string): void => {
    step(workflow, name)['run'] = run;
  };
  const BARE =
    '"$WRANGLER" deploy "$RUNNER_TEMP/artifact/index.js" --no-bundle --assets "$RUNNER_TEMP/artifact/dist" -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env"';

  const cases: [string, (w: Workflow) => void, string][] = [
    // The workflow
    [
      'top-level permissions',
      (w) => {
        w['permissions'] = { contents: 'write' };
      },
      'top-level permissions must be {}',
    ],
    [
      'a workflow-level env',
      (w) => {
        w['env'] = { NODE_OPTIONS: '--require=x' };
      },
      'workflow key env is not allowed',
    ],
    [
      'workflow-level defaults',
      (w) => {
        w['defaults'] = { run: { shell: 'python' } };
      },
      'workflow key defaults is not allowed',
    ],
    [
      'a pull_request_target trigger',
      (w) => {
        w['on'] = { pull_request_target: {} };
      },
      'the pull_request_target trigger is not allowed',
    ],
    [
      'a workflow_run trigger',
      (w) => {
        w['on'] = { workflow_dispatch: {}, workflow_run: {} };
      },
      'the workflow_run trigger is not allowed',
    ],
    [
      'a push trigger on a dispatch-only workflow',
      (w) => {
        w['on'] = { workflow_dispatch: {}, push: {} };
      },
      'must be started by workflow_dispatch only',
    ],
    // The token job
    [
      'a write permission',
      (w) => {
        deploy(w)['permissions'] = { contents: 'write' };
      },
      'permission contents: write is not allowed',
    ],
    [
      'the Actions API in a token job',
      (w) => {
        deploy(w)['permissions'] = { contents: 'read', actions: 'read' };
      },
      'contents: read only',
    ],
    [
      'an expression as the environment',
      (w) => {
        deploy(w)['environment'] = '${{ inputs.target }}';
      },
      'environment must be the literal staging or production',
    ],
    [
      'a missing main guard',
      (w) => {
        deploy(w)['if'] = "needs.verify.outputs.action == 'deploy'";
      },
      'if: must be exactly',
    ],
    [
      'a negated main guard',
      (w) => {
        deploy(w)['if'] =
          "needs.verify.outputs.action == 'deploy' && !(github.ref == 'refs/heads/main')";
      },
      'if: must be exactly',
    ],
    [
      'an || in the guard',
      (w) => {
        deploy(w)['if'] =
          "needs.verify.outputs.action == 'deploy' && github.ref == 'refs/heads/main' || true";
      },
      'if: must be exactly',
    ],
    [
      'a cancelling concurrency group',
      (w) => {
        deploy(w)['concurrency'] = { group: 'deploy-production', 'cancel-in-progress': true };
      },
      'concurrency must be group deploy-production',
    ],
    [
      'a container',
      (w) => {
        deploy(w)['container'] = 'node:26';
      },
      'job key container is not allowed',
    ],
    [
      'services',
      (w) => {
        deploy(w)['services'] = { x: { image: 'y' } };
      },
      'job key services is not allowed',
    ],
    [
      'job defaults',
      (w) => {
        deploy(w)['defaults'] = { run: { shell: 'python' } };
      },
      'job key defaults is not allowed',
    ],
    [
      'continue-on-error on the job',
      (w) => {
        deploy(w)['continue-on-error'] = true;
      },
      'job key continue-on-error is not allowed',
    ],
    [
      'a reusable workflow with inherited secrets',
      (w) =>
        void Object.assign(deploy(w), { uses: './.github/workflows/x.yml', secrets: 'inherit' }),
      'job key uses is not allowed',
    ],
    [
      'a secret in the job env',
      (w) => {
        jobEnv(w)['X'] = '${{ secrets.CLOUDFLARE_API_TOKEN }}';
      },
      'the job env must be exactly',
    ],
    [
      'a redefined WRANGLER',
      (w) => {
        jobEnv(w)['WRANGLER'] = '/tmp/evil';
      },
      'the job env must be exactly',
    ],
    [
      'a Cloudflare variable in the job env',
      (w) => {
        jobEnv(w)['CLOUDFLARE_API_BASE_URL'] = 'https://x.example';
      },
      'the job env must be exactly',
    ],
    // Steps
    [
      'a shell override',
      (w) => {
        step(w, CHECK)['shell'] = 'python {0}';
      },
      'step key shell is not allowed',
    ],
    [
      'continue-on-error on a judge',
      (w) => {
        step(w, 'Judge the breached-password list')['continue-on-error'] = true;
      },
      'step key continue-on-error is not allowed',
    ],
    [
      'always() on the deploy',
      (w) => {
        step(w, DEPLOY)['if'] = 'always()';
      },
      'no if: on this step',
    ],
    [
      'a weakened cleanup condition',
      (w) => {
        step(w, 'Remove the secrets file')['if'] = 'success()';
      },
      'if: must be always()',
    ],
    [
      'an unpinned action',
      (w) => {
        step(w, 'Check out')['uses'] = 'actions/checkout@v7';
      },
      'actions are pinned to a full commit SHA',
    ],
    [
      'another commit of an allowed action',
      (w) => {
        step(w, 'Check out')['uses'] = `actions/checkout@${'a'.repeat(40)}`;
      },
      'is not allowed in a token job',
    ],
    [
      'persisted credentials',
      (w) => {
        step(w, 'Check out')['with'] = {};
      },
      'checkout must set persist-credentials: false',
    ],
    [
      'checkout of another ref',
      (w) => {
        step(w, 'Check out')['with'] = { 'persist-credentials': false, ref: 'other' };
      },
      'the action inputs differ',
    ],
    [
      'the artifact downloaded into the workspace',
      (w) => {
        step(w, 'Download the deploy artifact')['with'] = {
          name: 'deploy-production',
          path: '${{ github.workspace }}',
        };
      },
      'the action inputs differ',
    ],
    [
      "the other environment's artifact",
      (w) => {
        step(w, 'Download the deploy artifact')['with'] = {
          name: 'deploy-staging',
          path: '${{ runner.temp }}/artifact',
        };
      },
      'the action inputs differ',
    ],
    [
      'an action outside the allowlist',
      (w) => {
        deploy(w).steps.push({ name: 'Cache', uses: `actions/cache@${'a'.repeat(40)}` });
      },
      'is not allowed in a token job',
    ],
    [
      'a cache input',
      (w) => {
        step(w, 'Set up Node.js (version from .node-version)')['with'] = {
          'node-version-file': '.node-version',
          cache: 'pnpm',
        };
      },
      'the action inputs differ',
    ],
    [
      'an expression inside run',
      (w) => setRun(w, CHECK, 'node scripts/deploy/verify-artifact.ts ${{ inputs.confirm }}'),
      'no ${{ }} expression inside run:',
    ],
    [
      'another command',
      (w) => setRun(w, CHECK, 'curl https://example.com'),
      'command not allowed in a token job: curl',
    ],
    [
      'a command chained after a script',
      (w) => setRun(w, CHECK, 'node scripts/deploy/verify-artifact.ts production; curl x'),
      'command not allowed',
    ],
    [
      'a script outside scripts/deploy',
      (w) => setRun(w, CHECK, 'node scripts/deploy/../../evil.js'),
      'command not allowed',
    ],
    [
      'a test file run as a script',
      (w) => setRun(w, CHECK, 'node scripts/deploy/lib/cli.test.ts'),
      'command not allowed',
    ],
    [
      'a quoted newline hiding a command',
      (w) => setRun(w, CHECK, 'node scripts/deploy/verify-artifact.ts "a\n#"; curl x'),
      'command not allowed',
    ],
    [
      'a pnpm run',
      (w) => setRun(w, CHECK, 'pnpm install --frozen-lockfile'),
      'command not allowed',
    ],
    [
      'a write to GITHUB_ENV',
      (w) => setRun(w, CHECK, 'echo "X=1" >> "$GITHUB_ENV"'),
      'command not allowed',
    ],
    [
      'wrangler without -c',
      (w) => setRun(w, DEPLOY, runOf(DEPLOY).replace(' -c "$CONFIG"', '')),
      'not an allowed wrangler command',
    ],
    [
      'wrangler without the empty env-file',
      (w) => setRun(w, DEPLOY, runOf(DEPLOY).replace(' --env-file "$RUNNER_TEMP/empty.env"', '')),
      'not an allowed wrangler command',
    ],
    [
      'wrangler with the wrong --env',
      (w) => setRun(w, DEPLOY, runOf(DEPLOY).replace('--env production', '--env staging')),
      'wrangler needs exactly --env production',
    ],
    [
      'wrangler with --env from a variable',
      (w) => setRun(w, DEPLOY, runOf(DEPLOY).replace('--env production', '--env "$TARGET"')),
      'wrangler needs exactly --env production',
    ],
    [
      'wrangler with a second --env',
      (w) => setRun(w, DEPLOY, `${runOf(DEPLOY).trim()} -e staging`),
      'unexpected text after the wrangler command',
    ],
    [
      'a relative secrets file',
      (w) =>
        setRun(
          w,
          DEPLOY,
          runOf(DEPLOY).replace(
            '--secrets-file "$RUNNER_TEMP/secrets.json"',
            '--secrets-file secrets.json',
          ),
        ),
      'not an allowed wrangler command',
    ],
    [
      'an unlisted wrangler command',
      (w) =>
        setRun(
          w,
          DEPLOY,
          '"$WRANGLER" delete -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env production',
        ),
      'not an allowed wrangler command',
    ],
    [
      'a deploy without --env (D-115)',
      (w) => setRun(w, DEPLOY, BARE),
      'not an allowed wrangler command',
    ],
    [
      'the detective check outside its step',
      (w) =>
        setRun(
          w,
          DEPLOY,
          '"$WRANGLER" deployments list --name dar-alwaqar-api --json -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env"',
        ),
      'runs without --env, so only in',
    ],
    [
      'wrangler outside the empty folder',
      (w) => {
        delete step(w, DEPLOY)['working-directory'];
      },
      'wrangler runs in the empty folder',
    ],
    [
      'working-directory on a script step',
      (w) => {
        step(w, CHECK)['working-directory'] = 'apps/api';
      },
      'only wrangler steps set working-directory',
    ],
    [
      'wrangler without the explicit API URL',
      (w) => {
        delete env(w, DEPLOY)['CLOUDFLARE_API_BASE_URL'];
      },
      "a wrangler step's env is exactly",
    ],
    [
      'CLOUDFLARE_ENV next to wrangler',
      (w) => {
        env(w, DEPLOY)['CLOUDFLARE_ENV'] = 'production';
      },
      "a wrangler step's env is exactly",
    ],
    [
      'NODE_OPTIONS on a script step',
      (w) => {
        step(w, CHECK)['env'] = { NODE_OPTIONS: '--require=x' };
      },
      'this step takes no env',
    ],
    [
      'a Worker secret next to wrangler',
      (w) => {
        env(w, DEPLOY)['MFA_TOTP_KEYS'] = '${{ secrets.MFA_TOTP_KEYS }}';
      },
      "a wrangler step's env is exactly",
    ],
    [
      'the token next to a script',
      (w) => {
        step(w, CHECK)['env'] = { T: '${{ secrets.CLOUDFLARE_API_TOKEN }}' };
      },
      'this step takes no env',
    ],
    [
      'an indexed secret',
      (w) => {
        step(w, CHECK)['env'] = { T: "${{ secrets['CLOUDFLARE_API_TOKEN'] }}" };
      },
      'secrets are read only as ${{ secrets.NAME }}',
    ],
    [
      'all secrets as JSON',
      (w) => {
        env(w, 'Write the Worker secrets file')['ALL'] = '${{ toJSON(secrets) }}';
      },
      'secrets are read only as ${{ secrets.NAME }}',
    ],
    [
      'an extra key in the secrets step',
      (w) => {
        env(w, 'Write the Worker secrets file')['X'] = '1';
      },
      "the secrets step's env is exactly",
    ],
    [
      'a secret in with:',
      (w) => {
        step(w, 'Download the deploy artifact')['with'] = { name: '${{ secrets.X }}' };
      },
      'the action inputs differ',
    ],
    // Jobs without an environment
    [
      'a secret in a job without an environment',
      (w) => {
        (jobOf(w, 'build-production').steps[0] as Record<string, unknown>)['env'] = {
          T: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        };
      },
      'a job without an environment may not use secrets',
    ],
    [
      'a step key outside the allowlist anywhere',
      (w) => {
        (jobOf(w, 'verify').steps[2] as Record<string, unknown>)['shell'] = 'bash';
      },
      'step key shell is not allowed',
    ],
  ];

  it.each(cases)('%s', (_label, mutate, expected) => {
    expect(broken(mutate)).toContain(expected);
  });

  it.each<[string, (w: Workflow) => void, string]>([
    [
      'a renamed step borrowing always()',
      (w) => {
        Object.assign(step(w, DEPLOY), { name: 'Remove the secrets file', if: 'always()' });
      },
      'this step runs exactly its own command',
    ],
    [
      'a script added to a wrangler step',
      (w) => {
        setRun(
          w,
          DEPLOY,
          `${runOf(DEPLOY).trim()}\nnode scripts/deploy/smoke.ts production --no-hash`,
        );
      },
      'a wrangler step runs only wrangler',
    ],
    [
      'a script added to the secrets step',
      (w) => {
        setRun(
          w,
          'Write the Worker secrets file',
          'node scripts/deploy/write-secrets.ts production "$RUNNER_TEMP/secrets.json"\nnode scripts/deploy/smoke.ts production --no-hash',
        );
      },
      'the secrets step runs only write-secrets.ts',
    ],
    [
      'a self-hosted runner',
      (w) => {
        deploy(w)['runs-on'] = 'self-hosted';
      },
      'a token job runs on ubuntu-24.04',
    ],
  ])('%s', (_label, mutate, expected) => {
    expect(broken(mutate)).toContain(expected);
  });

  it('keeps the migration condition required in data.yml', () => {
    const workflow = structuredClone(load('data.yml'));
    delete stepOf(jobOf(workflow, 'apply-production'), 'Apply the migrations')['if'];
    expect(workflowProblems(`${DIR}/data.yml`, workflow).join('\n')).toContain(
      "if: must be needs.validate.outputs.action == 'migrate'",
    );
  });

  it('refuses a long run of dashes without exponential backtracking', () => {
    const hostile = `node scripts/deploy/verify-artifact.ts ${'--- '.repeat(5000)}!`;
    expect(broken((w) => setRun(w, CHECK, hostile))).toContain('command not allowed');
  });

  it('requires the exact push condition on token jobs in ci.yml', () => {
    const workflow = structuredClone(load('ci.yml'));
    jobOf(workflow, 'deploy-staging')['if'] = "github.ref == 'refs/heads/main'";
    expect(workflowProblems(`${DIR}/ci.yml`, workflow).join('\n')).toContain(
      "github.event_name == 'push'",
    );
  });

  it('keeps --env out of the steps that run without it by design', () => {
    const workflow = structuredClone(load('deploy.yml'));
    const list = stepOf(
      jobOf(workflow, 'staging-proofs'),
      'List the top-level Worker (detective check)',
    );
    list['run'] = (list['run'] as string).replace(
      '--env-file "$RUNNER_TEMP/empty.env"',
      '--env-file "$RUNNER_TEMP/empty.env" --env staging',
    );
    expect(workflowProblems(FILE, workflow).join('\n')).toContain(
      'unexpected text after the wrangler command',
    );
  });

  it('refuses a data step condition that runs both actions', () => {
    const workflow = structuredClone(load('data.yml'));
    stepOf(jobOf(workflow, 'apply-production'), 'Run the data fix')['if'] = 'always()';
    expect(workflowProblems(`${DIR}/data.yml`, workflow).join('\n')).toContain(
      "if: must be needs.validate.outputs.action == 'fix'",
    );
  });

  describe('the restore and migrate-up-to gates of data.yml (D-110)', () => {
    const dataProblems = (
      job: string,
      mutate: (step: (name: string) => Record<string, unknown>) => void,
    ) => {
      const workflow = structuredClone(load('data.yml'));
      mutate((name) => stepOf(jobOf(workflow, job), name));
      return workflowProblems(`${DIR}/data.yml`, workflow).join('\n');
    };
    const BOOKMARK = 'Restore to a bookmark';

    it.each(['apply-staging', 'apply-production'])('%s: refuses each weakened gate', (job) => {
      const cases: [(step: (name: string) => Record<string, unknown>) => void, string][] = [
        [
          (s) => delete s('Require the checkout to say closed')['if'],
          "if: must be needs.validate.outputs.needs_closed == 'true'",
        ],
        [
          (s) => {
            s('Require the checkout to say closed')['run'] =
              `node scripts/deploy/read-target.ts ${job.slice(6)}`;
          },
          'runs exactly its own command',
        ],
        [
          (s) => {
            s('Require proof that the service is closed')['if'] =
              "needs.validate.outputs.action == 'fix'";
          },
          "action == 'time-travel'",
        ],
        [
          (s) => {
            s('Require proof that the service is closed')['run'] =
              'node scripts/deploy/remote-check.ts bookmark "$RUNNER_TEMP/closed.json"';
          },
          'runs exactly its own command',
        ],
        [
          (s) => {
            s('Read the latest erasure preview')['run'] = (
              s('Read the latest erasure preview')['run'] as string
            ).replace("state = 'done'", "state <> 'x'");
          },
          'runs exactly its own command',
        ],
        [
          (s) => {
            s(BOOKMARK)['if'] = "needs.validate.outputs.action == 'time-travel'";
          },
          "restore_kind == 'bookmark'",
        ],
        [
          (s) => {
            (s(BOOKMARK)['env'] as Record<string, string>)['RESTORE_POINT'] =
              '${{ inputs.restore_point }}';
          },
          "a wrangler step's env is exactly",
        ],
        [
          (s) => {
            delete (s(BOOKMARK)['env'] as Record<string, string>)['RESTORE_POINT'];
          },
          "a wrangler step's env is exactly",
        ],
        [
          (s) => {
            s(BOOKMARK)['run'] = (s(BOOKMARK)['run'] as string).replace(
              '"$RESTORE_POINT"',
              '${{ needs.validate.outputs.restore_point }}',
            );
          },
          'no ${{ }} expression inside run:',
        ],
        [
          (s) => {
            (s('Keep only the migrations up to the chosen one')['env'] as Record<string, string>)[
              'UP_TO'
            ] = '${{ inputs.up_to }}';
          },
          "this step's env is exactly UP_TO",
        ],
        [
          (s) => {
            s('Keep only the migrations up to the chosen one')['if'] = 'always()';
          },
          "up_to != ''",
        ],
        [
          (s) => {
            s('Confirm the database is at the chosen migration')['run'] =
              'node scripts/deploy/remote-check.ts bookmark "$RUNNER_TEMP/applied.json"';
          },
          'runs exactly its own command',
        ],
        [
          (s) => {
            s('Record the restore in the job summary')['env'] = { RESTORE_POINT: 'x' };
          },
          'this step takes no env',
        ],
      ];
      for (const [mutate, expected] of cases) expect(dataProblems(job, mutate)).toContain(expected);
    });
  });

  it('refuses a workflow file that does not end in .yml', () => {
    expect(workflowProblems(`${DIR}/x.yaml`, load('pr-message.yml'))).toEqual([
      `${DIR}/x.yaml: workflow files end in .yml`,
    ]);
  });

  it('rejects malformed input', () => {
    expect(workflowProblems('x.yml', null)).toEqual(['x.yml: not a workflow']);
    expect(workflowProblems('x.yml', { permissions: {} })).toEqual(['x.yml: no jobs']);
    expect(workflowProblems('x.yml', { permissions: {}, jobs: { a: 1 } })).toEqual([
      'x.yml job a: not a job',
    ]);
    expect(
      workflowProblems('x.yml', {
        permissions: {},
        jobs: { a: { permissions: {}, steps: [1], environment: 'staging' } },
      }).join('\n'),
    ).toContain('step 1 is not a step');
  });
});

describe('commands', () => {
  it('joins continuation lines and collapses spaces, keeping comment-like lines', () => {
    expect(commands('a \\\n  b\n# c\n\n  d  ')).toEqual(['a b', '# c', 'd']);
  });
});
