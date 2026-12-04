// Usage (from apps/api): node scripts/maintenance/bootstrap-admin.ts [--persist-to <folder>]
// Creates the first admin on the LOCAL database. Prompts for the admin's name and gender, prints the
// login code and a temporary password once, and does nothing if an admin already exists. The
// remote (staging and production) path is part of T0.8 and needs the maintainer's approval.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import Argon2Init from '@phi-ag/argon2/node';
import { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { bootstrapAdmin, parseGender } from '../lib/bootstrap.ts';

const { values } = parseArgs({ options: { 'persist-to': { type: 'string' } } });

const rl = createInterface({ input: process.stdin, output: process.stdout });
try {
  const name = await rl.question('Admin full name: ');
  const gender = parseGender(await rl.question('Gender (male/female): '));
  const result = await bootstrapAdmin({
    cwd: process.cwd(),
    persistTo: values['persist-to'],
    name,
    gender,
    makeHasher: async () => {
      const argon2 = await Argon2Init();
      return createPasswordHasher(() => argon2);
    },
  });
  if (!result.created) {
    process.stdout.write('An admin already exists; nothing was changed.\n');
  } else {
    process.stdout.write(
      `Admin created. Write these down now; they are not shown again.\n  Login code: ${result.loginCode}\n  Temporary password: ${result.password}\n  The password must be changed at first sign-in.\n`,
    );
  }
} finally {
  rl.close();
}
