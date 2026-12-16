// Shared helpers for the scripts/deploy entry points: reading the run's settings from the environment,
// writing step outputs, and failing with a message that names no value.
import { appendFileSync } from 'node:fs';

export class UsageError extends Error {
  override readonly name = 'UsageError';
}

/** A required environment variable, or a usage error naming only the variable. */
export function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new UsageError(`${name} is not set`);
  return value;
}

const OUTPUT_NAME = /^[a-z_]+$/;
const OUTPUT_VALUE = /^[A-Za-z0-9_./-]*$/;

/** Appends `name=value` to `$GITHUB_OUTPUT`; values are restricted so they can never inject lines. */
export function writeOutput(env: NodeJS.ProcessEnv, name: string, value: string): void {
  if (!OUTPUT_NAME.test(name) || !OUTPUT_VALUE.test(value)) {
    throw new UsageError(`refusing to write output ${name}`);
  }
  const file = env['GITHUB_OUTPUT'];
  if (file === undefined || file === '') return;
  appendFileSync(file, `${name}=${value}\n`);
}

/** Runs an entry point: any thrown error becomes one stderr line and exit code 1. */
export async function main(run: () => void | Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'failed'}\n`);
    process.exitCode = 1;
  }
}
