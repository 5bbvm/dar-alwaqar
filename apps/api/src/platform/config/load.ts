import type { Logger } from '../observability/logger.ts';
import { type AppConfig, ConfigError, parseConfig } from './schema.ts';

/** Parses the configuration at startup; on failure logs `config_invalid` (no values) and rethrows. */
export function loadConfig(env: unknown, logger: Logger): AppConfig {
  try {
    return parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      logger.error({ event: 'config_invalid', issues: error.issues });
    throw error;
  }
}
