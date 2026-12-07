// Usage (from apps/api): node scripts/maintenance/break-glass-mfa.ts [--persist-to <folder>]
// Resets a locked-out admin's password and MFA on the LOCAL database (D-039.3, D-097), after the
// account holder has checked the admin's identity face to face. Prompts for the login code and a
// typed confirmation; prints a temporary password once. No target or secret is ever taken from the
// command line. Production has no break-glass until T0.8 decides the remote path. Runbook:
// docs/operations/mfa-break-glass.md.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import Argon2Init from '@phi-ag/argon2/node';
import { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import {
  breakGlass,
  confirms,
  displayName,
  findTarget,
  parseLoginCode,
} from '../lib/break-glass.ts';

const { values } = parseArgs({ options: { 'persist-to': { type: 'string' } } });
const deps = {
  cwd: process.cwd(),
  persistTo: values['persist-to'],
  makeHasher: async () => {
    const argon2 = await Argon2Init();
    return createPasswordHasher(() => argon2);
  },
};

const rl = createInterface({ input: process.stdin, output: process.stdout });
try {
  const loginCode = parseLoginCode(await rl.question('Login code of the admin to reset: '));
  const target = findTarget(deps, loginCode);
  if (target === null) {
    process.stdout.write('No active admin account has that login code; nothing was changed.\n');
    process.exitCode = 1;
  } else {
    const shown = displayName(target.name);
    process.stdout.write(`Account: ${shown.text}\n`);
    if (shown.altered) {
      process.stdout.write('Warning: the stored name contains hidden characters, shown escaped.\n');
    }
    process.stdout.write(
      'This ends all their sessions, deletes their passkeys, TOTP and codes, and sets a temporary password.\nOnly continue if you have checked their identity face to face.\n',
    );
    if (!confirms(await rl.question(`Type "RESET ${loginCode}" to continue: `), loginCode)) {
      process.stdout.write('Not confirmed; nothing was changed.\n');
      process.exitCode = 1;
    } else {
      const result = await breakGlass(deps, target);
      if (!result.applied) {
        process.stdout.write('Break-glass did not complete; nothing was printed. Run it again.\n');
        process.exitCode = 1;
      } else {
        process.stdout.write(
          `Done. Hand this over in person now; it is not shown again.\n  Temporary password: ${result.password}\n  At the next sign-in they change it and enrol a passkey and TOTP.\n`,
        );
      }
    }
  }
} finally {
  rl.close();
}
