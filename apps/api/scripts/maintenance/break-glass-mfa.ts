// Usage: node scripts/maintenance/break-glass-mfa.ts [--persist-to <folder> | --remote <staging|production>]
// Resets a locked-out admin's password and MFA (D-039.3, D-097) on the local database, or on a
// deployed one with --remote (D-106), after the account holder has checked the admin's identity face
// to face. Prompts for the login code and a typed confirmation; prints a temporary password once. No
// target or secret is ever taken from the command line. Runbook: docs/operations/mfa-break-glass.md.
import { createInterface, type Interface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import Argon2Init from '@phi-ag/argon2/node';
import { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import {
  breakGlass,
  confirms,
  displayName,
  findTarget,
  parseLoginCode,
} from '../lib/break-glass.ts';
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
const refuse = (text: string): void => {
  say(text);
  process.exitCode = 1;
};

async function run(): Promise<void> {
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
  const loginCode = parseLoginCode(await ask('Login code of the admin to reset: '));
  const target = await findTarget(db, loginCode);
  if (target === null) {
    return refuse('No active admin account has that login code; nothing was changed.\n');
  }
  const shown = displayName(target.name);
  say(`Account: ${shown.text}\n`);
  if (shown.altered) {
    say('Warning: the stored name contains hidden characters, shown escaped.\n');
  }
  say(
    'This ends all their sessions, deletes their passkeys, TOTP and codes, and sets a temporary password.\nOnly continue if you have checked their identity face to face.\n',
  );
  if (!confirms(await ask(`Type "RESET ${loginCode}" to continue: `), loginCode)) {
    return refuse('Not confirmed; nothing was changed.\n');
  }
  // Closed first: an open prompt would take Ctrl+C before `uninterrupted` sees it.
  terminal?.close();
  say('Resetting. This can take up to about two minutes. Do not close this window.\n');
  const result = await uninterrupted(() =>
    breakGlass(
      {
        db,
        makeHasher: async () => {
          const argon2 = await Argon2Init();
          return createPasswordHasher(() => argon2);
        },
      },
      target,
    ),
  );
  if (result.applied) {
    say(
      `Done. Hand this over in person now; it is not shown again.\n  Temporary password: ${result.password}\n  At the next sign-in they change it and enrol a passkey and TOTP.\n`,
    );
  } else {
    refuse(
      `${result.problem === undefined ? '' : `${result.problem}\n`}Break-glass could not be confirmed, so no password is shown. Run it again.\n`,
    );
  }
  say(
    operationsLine(
      'break-glass-mfa',
      environment,
      result.requestId,
      result.applied ? 'applied' : 'uncertain',
    ),
  );
}

try {
  await run();
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(`${error instanceof Error ? error.message : 'The command failed.'}\n`);
} finally {
  terminal?.close();
}
