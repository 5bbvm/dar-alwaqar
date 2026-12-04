// The Worker's configuration (D-058): string vars and secrets only. Bindings (D1, queues) never pass
// through this schema. Errors name the failing keys and issue codes, never the values.
import { z } from 'zod';

// Workers forbids code generation; zod's JIT is never needed (it would fall back anyway).
z.config({ jitless: true });

export const ENVIRONMENTS = ['development', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

const envSchema = z.object({
  ENVIRONMENT: z.enum(ENVIRONMENTS),
});

export interface AppConfig {
  readonly environment: Environment;
}

export interface ConfigIssue {
  readonly path: string;
  readonly code: string;
}

export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(
      `Invalid configuration: ${issues.map((issue) => `${issue.path} (${issue.code})`).join(', ')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/** Validates the environment. Unknown keys (bindings, other vars) are ignored. */
export function parseConfig(env: unknown): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.') || '(root)',
        code: issue.code,
      })),
    );
  }
  return { environment: result.data.ENVIRONMENT };
}
