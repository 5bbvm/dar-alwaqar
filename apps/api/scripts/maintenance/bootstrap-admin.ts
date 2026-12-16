// Usage: node scripts/maintenance/bootstrap-admin.ts [--persist-to <folder> | --remote <staging|production>]
// Creates the first admin on the local database, or on a deployed one with --remote (D-106). Prompts
// for the admin's name and gender, prints the login code and a temporary password once, and does
// nothing if an admin already exists. Runbook: docs/operations/bootstrap-admin.md.
import { createInterface, type Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import Argon2Init from '@phi-ag/argon2/node';
import { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { bootstrapAdmin, parseGender } from '../lib/bootstrap.ts';
import { readHidden } from '../lib/hidden-prompt.ts';
import { openOperator, operationsLine, operatorArgs, uninterrupted } from '../lib/operator.ts';

const say = (text: string): void => {
  process.stdout.write(text);
};
/** Opened at the first visible question, after any hidden prompt: the two would compete for keys. */
let terminal: Interface | undefined;
const ask = (question: string): Promise<string> => {
  terminal ??= createInterface({ input: process.stdin, output: process.stdout });
  return terminal.question(question);
};

try {
  const { persistTo, remote } = operatorArgs(process.argv.slice(2));
  const { db, environment } = await openOperator({
    local: { cwd: process.cwd(), persistTo },
    remote,
    config: fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url)),
    migrations: fileURLToPath(new URL('../../migrations', import.meta.url)),
    env: process.env,
    askHidden: (question) => readHidden(question, process.stdin, process.stdout),
    ask,
  });
  const name = await ask('Admin full name: ');
  const gender = parseGender(await ask('Gender (male/female): '));
  // Closed first: an open prompt would take Ctrl+C before `uninterrupted` sees it.
  terminal?.close();
  const result = await uninterrupted(() =>
    bootstrapAdmin({
      db,
      name,
      gender,
      makeHasher: async () => {
        const argon2 = await Argon2Init();
        return createPasswordHasher(() => argon2);
      },
      announce: ({ loginCode, personId }) =>
        say(
          `Creating the admin. Write these two down BEFORE the result appears:\n  Login code: ${loginCode}\n  Person ID: ${personId}\nThis can take up to about two minutes. Do not close this window.\n`,
        ),
    }),
  );
  if (result.outcome === 'admin_exists') {
    say('An admin already exists; nothing was changed.\n');
  } else {
    if (result.outcome === 'created') {
      say(
        `Admin created. Write these down now; they are not shown again.\n  Login code: ${result.loginCode}\n  Temporary password: ${result.password}\n  The password must be changed at first sign-in.\n`,
      );
    } else {
      process.exitCode = 1;
      say(
        `${result.problem === undefined ? '' : `${result.problem}\n`}The result could not be confirmed: an admin may or may not have been created.\nKeep both values from EVERY uncertain run:\n  Login code: ${result.loginCode}\n  Person ID: ${result.personId}\nRun this command again. If it says an admin already exists, use break-glass with the login code.\n`,
      );
    }
    say(operationsLine('bootstrap-admin', environment, result.requestId, result.outcome));
  }
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(`${error instanceof Error ? error.message : 'The command failed.'}\n`);
} finally {
  terminal?.close();
}
