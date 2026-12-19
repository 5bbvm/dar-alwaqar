// The rules every workflow must follow (T0.8a plan §3.1, D-036, D-092 item 1, D-104 answer 21,
// D-105), checked over the parsed YAML. Token jobs (jobs with an `environment`) are checked against
// closed allowlists: every key, action, input, environment variable, condition and command line must
// match one of the forms below exactly, so an edit that weakens a guard fails CI. The policy guards
// against drift; the workflows and this file are both maintainer-merge-only (D-104 answer 18).

type Yaml = unknown;
type Map = Readonly<Record<string, Yaml>>;

const isMap = (value: Yaml): value is Map =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const TOKEN_ENVIRONMENTS = ['staging', 'production'] as const;
type TokenEnvironment = (typeof TOKEN_ENVIRONMENTS)[number];

const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;
const FORBIDDEN_TRIGGERS = ['pull_request_target', 'workflow_run', 'schedule'];
const WORKFLOW_KEYS = new Set(['name', 'on', 'permissions', 'concurrency', 'jobs']);
/** Keys any job may use; token jobs use a narrower set (no outputs). */
const JOB_KEYS = new Set([
  'name',
  'needs',
  'if',
  'runs-on',
  'timeout-minutes',
  'permissions',
  'outputs',
  'steps',
  'environment',
  'concurrency',
  'env',
]);
const TOKEN_JOB_KEYS = new Set([...JOB_KEYS].filter((key) => key !== 'outputs'));
const STEP_KEYS = new Set(['name', 'id', 'uses', 'with', 'run', 'env', 'working-directory', 'if']);
const TOKEN_STEP_KEYS = new Set([...STEP_KEYS].filter((key) => key !== 'id'));
const ALLOWED_PERMISSIONS: Readonly<Record<string, string>> = { contents: 'read', actions: 'read' };

/** The only actions a token job may use, at exactly these commits, with exactly these inputs. */
const TOKEN_ACTIONS: Readonly<
  Record<string, (environment: TokenEnvironment) => Readonly<Record<string, Yaml>>>
> = {
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1': () => ({
    'persist-credentials': false,
  }),
  'pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115': () => ({}),
  'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1': () => ({
    'node-version-file': '.node-version',
  }),
  'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333': (environment) => ({
    name: `deploy-${environment}`,
    path: '${{ runner.temp }}/artifact',
  }),
};

const JOB_ENV: Readonly<Record<string, string>> = {
  WRANGLER: '${{ github.workspace }}/tools/deploy/node_modules/.bin/wrangler',
  CONFIG: '${{ github.workspace }}/apps/api/wrangler.jsonc',
  JOBS_CONFIG: '${{ github.workspace }}/apps/api/wrangler.jobs.jsonc',
  WRANGLER_SEND_METRICS: 'false',
};
const API_BASE_URL = 'https://api.cloudflare.com/client/v4';
const CLOUDFLARE_ENV: Readonly<Record<string, string>> = {
  CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
  CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
  CLOUDFLARE_API_BASE_URL: API_BASE_URL,
};
const WORKER_ENV: Readonly<Record<string, string>> = {
  AUTH_THROTTLE_KEY: '${{ secrets.AUTH_THROTTLE_KEY }}',
  MFA_TOTP_KEYS: '${{ secrets.MFA_TOTP_KEYS }}',
  MFA_RECOVERY_KEYS: '${{ secrets.MFA_RECOVERY_KEYS }}',
  ANALYTICS_READ: '${{ secrets.ANALYTICS_READ }}',
};
/** The validated inputs a step may receive, each only through its own variable (D-105, D-110). */
const STEP_INPUTS: Readonly<Record<string, string>> = {
  FIX_PATH: '${{ needs.validate.outputs.fix_path }}',
  RESTORE_POINT: '${{ needs.validate.outputs.restore_point }}',
};
/** The one node step that takes an input, and its env, exactly. */
const UP_TO_STEP = 'Keep only the migrations up to the chosen one';
const UP_TO_ENV: Readonly<Record<string, string>> = {
  UP_TO: '${{ needs.validate.outputs.up_to }}',
};
const WRANGLER_FOLDER = '${{ runner.temp }}/wr';

/** Job conditions a token job may have: main only, and in ci.yml a push. */
const CI_TOKEN_JOB_IF = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
const DISPATCH_TOKEN_JOB_IF =
  /^needs\.(?:verify|validate)\.outputs\.(?:action|environment) == '[a-z-]+' && github\.ref == 'refs\/heads\/main'$/;
/** Step conditions, each allowed only on the named steps. */
const STEP_CONDITIONS: Readonly<Record<string, string>> = {
  'Confirm Cloudflare Access still answers after the deploy': 'always()',
  'Remove the secrets file': 'always()',
  'List the top-level Worker (detective check)': 'always()',
  'Confirm no top-level Worker exists (D-093)': 'always()',
  'Apply the migrations': "needs.validate.outputs.action == 'migrate'",
  'Run the data fix': "needs.validate.outputs.action == 'fix'",
  'Require the checkout to say closed': "needs.validate.outputs.needs_closed == 'true'",
  'Read the latest erasure preview': "needs.validate.outputs.action == 'time-travel'",
  'Require proof that the service is closed': "needs.validate.outputs.action == 'time-travel'",
  [UP_TO_STEP]: "needs.validate.outputs.up_to != ''",
  'Read the migrations now applied': "needs.validate.outputs.action == 'migrate'",
  'Confirm the database is at the chosen migration': "needs.validate.outputs.action == 'migrate'",
  'Restore to a bookmark': "needs.validate.outputs.restore_kind == 'bookmark'",
  'Restore to a time': "needs.validate.outputs.restore_kind == 'timestamp'",
  'Record the restore in the job summary': "needs.validate.outputs.action == 'time-travel'",
};
/** In ci.yml only: steps whose condition is optional (the staging deploy always migrates). */
const OPTIONAL_CONDITION_IN_CI = new Set(['Apply the migrations']);
/**
 * The exact command lines of the conditioned steps, so a condition cannot be borrowed by renaming
 * another step, and of the Access check before a change, so it cannot keep its name and check nothing.
 * `{env}` is the job's environment.
 */
/** The newest finished erasure preview or reconciliation: the proof that the service is closed (D-110). */
const LATEST_PREVIEW =
  "SELECT finished_at FROM erasure_requests WHERE kind IN ('preview', 'reconcile') AND state = 'done' ORDER BY finished_at DESC LIMIT 1";
const PINNED_STEP_LINES: Readonly<Record<string, readonly string[]>> = {
  'Require Cloudflare Access when the target is reachable': [
    'node scripts/deploy/access-check.ts {env}',
  ],
  'Refuse a rollback while the service is closed': [
    'node scripts/deploy/read-target.ts {env} --open',
    'node scripts/deploy/check-open.ts {env}',
  ],
  'Confirm Cloudflare Access still answers after the deploy': [
    'node scripts/deploy/access-check.ts {env}',
  ],
  'Remove the secrets file': ['rm -f "$RUNNER_TEMP/secrets.json"'],
  'List the top-level Worker (detective check)': [
    'set +e',
    '"$WRANGLER" deployments list --name dar-alwaqar-api --json -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" > "$RUNNER_TEMP/top-level.out" 2>&1',
    'echo "$?" > "$RUNNER_TEMP/top-level.code"',
    '"$WRANGLER" deployments list --name dar-alwaqar-jobs --json -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" > "$RUNNER_TEMP/top-level-jobs.out" 2>&1',
    'echo "$?" > "$RUNNER_TEMP/top-level-jobs.code"',
    'exit 0',
  ],
  'Confirm no top-level Worker exists (D-093)': [
    'node scripts/deploy/remote-check.ts top-level "$RUNNER_TEMP/top-level.out" "$RUNNER_TEMP/top-level.code"',
    'node scripts/deploy/remote-check.ts top-level "$RUNNER_TEMP/top-level-jobs.out" "$RUNNER_TEMP/top-level-jobs.code"',
  ],
  'Apply the migrations': [
    '"$WRANGLER" d1 migrations apply DB --remote -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env}',
  ],
  'Run the data fix': [
    '"$WRANGLER" d1 execute DB --remote --file "$GITHUB_WORKSPACE/$FIX_PATH" -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env}',
  ],
  'Require the checkout to say closed': ['node scripts/deploy/read-target.ts {env} --closed'],
  'Read the latest erasure preview': [
    `"$WRANGLER" d1 execute DB --remote --json --command "${LATEST_PREVIEW}" -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env} > "$RUNNER_TEMP/closed.json"`,
  ],
  'Require proof that the service is closed': [
    'node scripts/deploy/remote-check.ts closed "$RUNNER_TEMP/closed.json"',
  ],
  [UP_TO_STEP]: ['node scripts/deploy/migrations-up-to.ts'],
  'Read the migrations now applied': [
    '"$WRANGLER" d1 execute DB --remote --json --command "SELECT name FROM d1_migrations ORDER BY id" -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env} > "$RUNNER_TEMP/applied.json"',
  ],
  'Confirm the database is at the chosen migration': [
    'node scripts/deploy/remote-check.ts migrations "$RUNNER_TEMP/applied.json"',
  ],
  'Restore to a bookmark': [
    '"$WRANGLER" d1 time-travel restore DB --bookmark "$RESTORE_POINT" --json -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env} > "$RUNNER_TEMP/restore.json"',
  ],
  'Restore to a time': [
    '"$WRANGLER" d1 time-travel restore DB --timestamp "$RESTORE_POINT" --json -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env" --env {env} > "$RUNNER_TEMP/restore.json"',
  ],
  'Record the restore in the job summary': [
    'node scripts/deploy/remote-check.ts restored "$RUNNER_TEMP/restore.json"',
  ],
};
/** Lines a wrangler step may hold besides its wrangler calls (capturing an expected failure). */
const WRANGLER_STEP_EXTRAS = new Set(['set +e', 'exit 0']);
const RUNNER = 'ubuntu-24.04';

/**
 * Every wrangler command a token job may run, between `"$WRANGLER"` and the hardened flags. Those with a
 * `step` run without --env by design, each only in its named step; `jobs` marks the one that reads the
 * jobs Worker's configuration (D-108).
 */
export const WRANGLER_COMMANDS: readonly {
  readonly args: string;
  readonly step?: string;
  readonly jobs?: true;
}[] = [
  { args: 'd1 migrations apply DB --remote' },
  {
    args: 'd1 execute DB --remote --json --command "SELECT COUNT(*) AS n FROM password_blocklist"',
  },
  { args: 'd1 execute DB --remote --json --command "SELECT name FROM d1_migrations ORDER BY id"' },
  { args: 'd1 execute DB --remote --file "$GITHUB_WORKSPACE/$FIX_PATH"' },
  { args: `d1 execute DB --remote --json --command "${LATEST_PREVIEW}"` },
  { args: 'd1 time-travel info DB --json' },
  { args: 'd1 time-travel restore DB --bookmark "$RESTORE_POINT" --json' },
  { args: 'd1 time-travel restore DB --timestamp "$RESTORE_POINT" --json' },
  {
    args: 'deploy "$RUNNER_TEMP/artifact/index.js" --no-bundle --assets "$RUNNER_TEMP/artifact/dist" --secrets-file "$RUNNER_TEMP/secrets.json" --message "$GITHUB_SHA"',
  },
  {
    args: 'deploy "$RUNNER_TEMP/artifact/jobs/index.js" --no-bundle --message "$GITHUB_SHA"',
    jobs: true,
  },
  {
    args: 'versions upload "$RUNNER_TEMP/artifact/index.js" --no-bundle --assets "$RUNNER_TEMP/artifact/dist" --var APP_ORIGIN:not-an-origin',
  },
  { args: 'rollback -m "rollback by run $GITHUB_RUN_ID" -y' },
  {
    args: 'deploy "$RUNNER_TEMP/artifact/index.js" --no-bundle --assets "$RUNNER_TEMP/artifact/dist"',
    step: 'Attempt a bare deploy (proof)',
  },
  {
    args: 'deployments list --name dar-alwaqar-api --json',
    step: 'List the top-level Worker (detective check)',
  },
  {
    args: 'deployments list --name dar-alwaqar-jobs --json',
    step: 'List the top-level Worker (detective check)',
  },
];
export const HARDENED = ' -c "$CONFIG" --env-file "$RUNNER_TEMP/empty.env"';
const HARDENED_JOBS = HARDENED.replace('$CONFIG', '$JOBS_CONFIG');
const REDIRECT = /^(?: > "\$RUNNER_TEMP\/[a-z-]+\.(?:json|out)"(?: 2>&1)?)?$/;

/** The other command lines a token job may run, exactly. */
const FIXED_LINES = new Set([
  'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --filter @dar-alwaqar/deploy-tools',
  'mkdir "$RUNNER_TEMP/wr"',
  ': > "$RUNNER_TEMP/empty.env"',
  'rm -f "$RUNNER_TEMP/secrets.json"',
  'set +e',
  'exit 0',
]);
const EXIT_CODE_LINE = /^echo "\$\?" > "\$RUNNER_TEMP\/[a-z-]+\.code"$/;
/** `node scripts/deploy/<entry>.ts` with plain arguments: words, flags, or quoted $RUNNER_TEMP paths. */
const NODE_LINE =
  /^node scripts\/deploy\/[a-z]+(?:-[a-z]+)*\.ts(?: (?:[a-z0-9-]+|"\$RUNNER_TEMP\/[a-z0-9-]+(?:\.[a-z]+)?"))*$/;

/** The run text's lines, with `\` continuations joined and runs of spaces collapsed. */
export function commands(run: string): string[] {
  return run
    .replace(/\\\r?\n\s*/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line !== '');
}

/** Every `${{ }}` expression in a value, at any depth. */
function expressions(value: Yaml): string[] {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((match) => (match[1] ?? '').trim());
}
/** Context names are case-insensitive in GitHub expressions. */
const usesSecrets = (value: Yaml): boolean =>
  expressions(value).some((expression) => /\bsecrets\b/i.test(expression)) ||
  /\bsecrets:\s*inherit\b|"secrets":/i.test(JSON.stringify(value ?? ''));

function sameMap(actual: Yaml, expected: Readonly<Record<string, Yaml>>): boolean {
  const map = isMap(actual) ? actual : {};
  const keys = Object.keys(map);
  return (
    keys.length === Object.keys(expected).length &&
    keys.every((key) => Object.hasOwn(expected, key) && map[key] === expected[key])
  );
}

/**
 * The staging smoke job (D-104 answer 4, D-106): it holds the smoke credentials, so the whole job is
 * fixed. It installs no package, runs only scripts/deploy, and gets no Cloudflare or Worker secret.
 */
export const SMOKE_ENVIRONMENT = 'staging-smoke';
const SMOKE_JOB: Readonly<Record<string, Yaml>> = {
  name: 'staging-smoke',
  needs: 'deploy-staging',
  if: CI_TOKEN_JOB_IF,
  'runs-on': RUNNER,
  'timeout-minutes': 10,
  environment: SMOKE_ENVIRONMENT,
  concurrency: { group: 'staging-smoke', 'cancel-in-progress': false },
  permissions: { contents: 'read' },
  steps: [
    {
      name: 'Check out',
      uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      with: { 'persist-credentials': false },
    },
    {
      name: 'Set up Node.js (version from .node-version)',
      uses: 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
      with: { 'node-version-file': '.node-version' },
    },
    {
      name: 'Download the deploy artifact',
      uses: 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
      with: { name: 'deploy-staging', path: '${{ runner.temp }}/artifact' },
    },
    {
      name: 'Check the artifact',
      run: 'node scripts/deploy/verify-artifact.ts staging "$RUNNER_TEMP/artifact"',
    },
    {
      name: 'Run the staging smoke suite',
      env: {
        SMOKE_ACCESS_ID: '${{ secrets.SMOKE_ACCESS_ID }}',
        SMOKE_ACCESS_SECRET: '${{ secrets.SMOKE_ACCESS_SECRET }}',
        SMOKE_LOGIN_CODE: '${{ secrets.SMOKE_LOGIN_CODE }}',
        SMOKE_PASSWORD: '${{ secrets.SMOKE_PASSWORD }}',
        SMOKE_TOTP_SECRET: '${{ secrets.SMOKE_TOTP_SECRET }}',
      },
      run: 'node scripts/deploy/staging-smoke.ts "$RUNNER_TEMP/artifact"',
    },
  ],
};

/** Whether two YAML values are the same, whatever the order of their keys. */
function sameYaml(a: Yaml, b: Yaml): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameYaml(item, b[index]));
  }
  if (isMap(a) && isMap(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameYaml(a[key], b[key]))
    );
  }
  return a === b;
}

type Add = (where: string, rule: string) => void;

export function workflowProblems(file: string, workflow: Yaml): string[] {
  const problems: string[] = [];
  const add: Add = (where, rule) => {
    problems.push(`${file}${where === '' ? '' : ` ${where}`}: ${rule}`);
  };
  if (!file.endsWith('.yml')) add('', 'workflow files end in .yml');
  if (!isMap(workflow)) {
    add('', 'not a workflow');
    return problems;
  }
  const isCi = file.endsWith('/ci.yml');
  const isDispatchOnly = file.endsWith('/deploy.yml') || file.endsWith('/data.yml');

  for (const key of Object.keys(workflow)) {
    if (!WORKFLOW_KEYS.has(key)) add('', `workflow key ${key} is not allowed`);
  }
  if (!isMap(workflow['permissions']) || Object.keys(workflow['permissions']).length !== 0) {
    add('', 'top-level permissions must be {}');
  }
  const on = workflow['on'];
  const triggers = isMap(on) ? Object.keys(on) : typeof on === 'string' ? [on] : [];
  for (const trigger of FORBIDDEN_TRIGGERS) {
    if (triggers.includes(trigger)) add('', `the ${trigger} trigger is not allowed`);
  }
  if (isDispatchOnly && triggers.join() !== 'workflow_dispatch') {
    add('', 'must be started by workflow_dispatch only');
  }

  const jobs = workflow['jobs'];
  if (!isMap(jobs)) {
    add('', 'no jobs');
    return problems;
  }
  for (const [jobName, job] of Object.entries(jobs)) {
    const where = `job ${jobName}`;
    if (!isMap(job)) {
      add(where, 'not a job');
      continue;
    }
    const isToken = job['environment'] !== undefined;
    const allowedKeys = isToken ? TOKEN_JOB_KEYS : JOB_KEYS;
    for (const key of Object.keys(job)) {
      if (!allowedKeys.has(key)) add(where, `job key ${key} is not allowed`);
    }
    const permissions = job['permissions'];
    if (!isMap(permissions)) add(where, 'must declare its permissions');
    else {
      for (const [scope, level] of Object.entries(permissions)) {
        if (ALLOWED_PERMISSIONS[scope] !== level) {
          add(where, `permission ${scope}: ${String(level)} is not allowed`);
        }
      }
    }
    const steps = Array.isArray(job['steps']) ? (job['steps'] as Yaml[]) : [];
    for (const [index, step] of steps.entries()) {
      if (!isMap(step)) {
        add(where, `step ${index + 1} is not a step`);
        continue;
      }
      const stepWhere = `${where} step ${typeof step['name'] === 'string' ? `"${step['name']}"` : index + 1}`;
      for (const key of Object.keys(step)) {
        if (!STEP_KEYS.has(key)) add(stepWhere, `step key ${key} is not allowed`);
      }
      const uses = step['uses'];
      if (typeof uses === 'string') {
        if (!PINNED.test(uses)) add(stepWhere, 'actions are pinned to a full commit SHA');
        if (uses.startsWith('actions/checkout@')) {
          const withMap = step['with'];
          if (!isMap(withMap) || withMap['persist-credentials'] !== false) {
            add(stepWhere, 'checkout must set persist-credentials: false');
          }
        }
      }
      const run = step['run'];
      if (typeof run === 'string' && run.includes('${{')) {
        add(stepWhere, 'no ${{ }} expression inside run: (pass values through env:)');
      }
    }
    if (job['environment'] === SMOKE_ENVIRONMENT) {
      if (!isCi || jobName !== SMOKE_ENVIRONMENT || !sameYaml(job, SMOKE_JOB)) {
        add(where, 'the staging smoke job differs from the one fixed in workflow-policy.ts');
      }
    } else if (isToken) tokenJobProblems(where, job, isCi, add);
    else if (usesSecrets(job)) add(where, 'a job without an environment may not use secrets');
  }
  return problems;
}

function tokenJobProblems(where: string, job: Map, isCi: boolean, add: Add): void {
  const environment = job['environment'];
  if (
    typeof environment !== 'string' ||
    !(TOKEN_ENVIRONMENTS as readonly string[]).includes(environment)
  ) {
    add(where, 'environment must be the literal staging or production');
    return;
  }
  const env = environment as TokenEnvironment;
  const condition = job['if'];
  const conditionOk = isCi
    ? condition === CI_TOKEN_JOB_IF
    : typeof condition === 'string' && DISPATCH_TOKEN_JOB_IF.test(condition);
  if (!conditionOk) {
    add(
      where,
      isCi
        ? `if: must be exactly ${CI_TOKEN_JOB_IF} (D-104 answer 21)`
        : "if: must be exactly needs.<job>.outputs.<name> == '<value>' && github.ref == 'refs/heads/main'",
    );
  }
  if (job['runs-on'] !== RUNNER)
    add(where, `a token job runs on ${RUNNER} (a fresh hosted runner)`);
  if (!sameMap(job['permissions'], { contents: 'read' })) {
    add(where, 'a token job has permissions contents: read only');
  }
  if (!sameMap(job['concurrency'], { group: `deploy-${env}`, 'cancel-in-progress': false })) {
    add(where, `concurrency must be group deploy-${env} without cancel-in-progress`);
  }
  if (!sameMap(job['env'], JOB_ENV)) {
    add(
      where,
      'the job env must be exactly WRANGLER, CONFIG, JOBS_CONFIG and WRANGLER_SEND_METRICS',
    );
  }
  const steps = Array.isArray(job['steps']) ? (job['steps'] as Yaml[]) : [];
  for (const [index, step] of steps.entries()) {
    if (isMap(step)) tokenStepProblems(`${where} step`, index, step, env, isCi, add);
  }
}

function tokenStepProblems(
  prefix: string,
  index: number,
  step: Map,
  env: TokenEnvironment,
  isCi: boolean,
  add: Add,
): void {
  const name = typeof step['name'] === 'string' ? step['name'] : '';
  const where = `${prefix} ${name === '' ? index + 1 : `"${name}"`}`;
  for (const key of Object.keys(step)) {
    if (!TOKEN_STEP_KEYS.has(key)) add(where, `step key ${key} is not allowed in a token job`);
  }
  for (const expression of expressions(step)) {
    if (/\bsecrets\b/i.test(expression) && !/^secrets\.[A-Z_]+$/.test(expression)) {
      add(where, 'secrets are read only as ${{ secrets.NAME }}');
    }
  }
  const expectedIf = STEP_CONDITIONS[name];
  if (step['if'] !== undefined || expectedIf !== undefined) {
    const optional = isCi && OPTIONAL_CONDITION_IN_CI.has(name) && step['if'] === undefined;
    if (!optional && step['if'] !== expectedIf) {
      add(where, expectedIf === undefined ? 'no if: on this step' : `if: must be ${expectedIf}`);
    }
  }

  const uses = step['uses'];
  if (typeof uses === 'string') {
    const inputs = TOKEN_ACTIONS[uses];
    if (inputs === undefined) add(where, `action ${uses} is not allowed in a token job`);
    else if (!sameMap(step['with'], inputs(env))) {
      add(where, 'the action inputs differ from the allowed ones');
    }
    for (const key of ['run', 'env', 'working-directory']) {
      if (step[key] !== undefined) add(where, `${key} is not allowed on an action step`);
    }
    return;
  }
  if (step['with'] !== undefined) add(where, 'with: is only for actions');
  const lines = commands(typeof step['run'] === 'string' ? step['run'] : '');
  if (lines.length === 0) add(where, 'a step runs an action or a command');
  const exact = PINNED_STEP_LINES[name];
  if (exact !== undefined) {
    const expected = exact.map((line) => line.replace('{env}', env));
    if (lines.join('\n') !== expected.join('\n')) {
      add(where, 'this step runs exactly its own command, nothing else');
    }
  }
  let callsWrangler = false;
  let writesSecrets = false;
  for (const line of lines) {
    if (line.startsWith('"$WRANGLER" ')) {
      callsWrangler = true;
      wranglerLineProblems(where, name, line, env, add);
    } else if (NODE_LINE.test(line)) {
      if (line.startsWith('node scripts/deploy/write-secrets.ts ')) writesSecrets = true;
    } else if (!FIXED_LINES.has(line) && !EXIT_CODE_LINE.test(line)) {
      add(where, `command not allowed in a token job: ${line.split(' ')[0]}`);
    }
  }
  const stepEnv = step['env'];
  // Secrets reach only the command they are for: a wrangler step holds only wrangler calls (and the
  // lines that capture an expected failure), the secrets step only write-secrets.ts.
  if (
    callsWrangler &&
    lines.some(
      (line) =>
        !line.startsWith('"$WRANGLER" ') &&
        !WRANGLER_STEP_EXTRAS.has(line) &&
        !EXIT_CODE_LINE.test(line),
    )
  ) {
    add(where, 'a wrangler step runs only wrangler');
  }
  if (writesSecrets && lines.length !== 1)
    add(where, 'the secrets step runs only write-secrets.ts');
  if (callsWrangler) {
    const inputs = Object.fromEntries(
      Object.entries(STEP_INPUTS).filter(([name]) =>
        lines.some((line) => line.includes(`$${name}`)),
      ),
    );
    const expected = { ...inputs, ...CLOUDFLARE_ENV };
    if (!sameMap(stepEnv, expected)) {
      add(
        where,
        `a wrangler step's env is exactly the Cloudflare token, the account ID and CLOUDFLARE_API_BASE_URL ${API_BASE_URL}`,
      );
    }
    if (step['working-directory'] !== WRANGLER_FOLDER) {
      add(where, `wrangler runs in the empty folder ${WRANGLER_FOLDER}`);
    }
    return;
  }
  if (writesSecrets) {
    if (!sameMap(stepEnv, WORKER_ENV)) {
      add(where, "the secrets step's env is exactly the three Worker secrets");
    }
  } else if (name === UP_TO_STEP) {
    if (!sameMap(stepEnv, UP_TO_ENV)) add(where, "this step's env is exactly UP_TO");
  } else if (stepEnv !== undefined) {
    add(where, 'this step takes no env');
  }
  if (step['working-directory'] !== undefined) {
    add(where, 'only wrangler steps set working-directory');
  }
}

function wranglerLineProblems(
  where: string,
  stepName: string,
  line: string,
  environment: TokenEnvironment,
  add: Add,
): void {
  const rest = line.slice('"$WRANGLER" '.length);
  for (const command of WRANGLER_COMMANDS) {
    const hardened = command.jobs === true ? HARDENED_JOBS : HARDENED;
    if (!rest.startsWith(`${command.args}${hardened}`)) continue;
    let tail = rest.slice(command.args.length + hardened.length);
    if (command.step === undefined) {
      const envFlag = ` --env ${environment}`;
      if (!tail.startsWith(envFlag)) {
        add(where, `wrangler needs exactly --env ${environment} after the hardened flags`);
        return;
      }
      tail = tail.slice(envFlag.length);
    } else if (command.step !== stepName) {
      add(where, `this wrangler command runs without --env, so only in "${command.step}"`);
      return;
    }
    if (!REDIRECT.test(tail)) add(where, 'unexpected text after the wrangler command');
    return;
  }
  add(
    where,
    'not an allowed wrangler command (each takes its -c "$CONFIG" or "$JOBS_CONFIG", --env-file "$RUNNER_TEMP/empty.env" and a literal --env)',
  );
}
