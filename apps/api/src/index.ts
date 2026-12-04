// Worker entry. The configuration and the D1 binding are validated at global scope: if either is
// invalid the Worker never loads, so no request is served (D-058).
import { env } from 'cloudflare:workers';
import { createApp } from './app.ts';
import { loadConfig } from './platform/config/load.ts';
import { loadDatabase } from './platform/db/binding.ts';
import { createLogger } from './platform/observability/logger.ts';

const logger = createLogger({ minLevel: 'info' });
const config = loadConfig(env, logger);
const db = loadDatabase(env, logger);

export default createApp(config, { db });
