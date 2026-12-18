import type { Logger } from '../observability/logger.ts';
import { type AppConfig, ConfigError, parseConfig } from './schema.ts';

/** Parses a configuration at startup; on failure logs `config_invalid` (no values) and rethrows. */
export function withConfigLog<T>(parse: () => T, logger: Logger): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ConfigError)
      logger.error({ event: 'config_invalid', issues: error.issues });
    throw error;
  }
}

export const loadConfig = (env: unknown, logger: Logger): AppConfig =>
  withConfigLog(() => parseConfig(env), logger);
