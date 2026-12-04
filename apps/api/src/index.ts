// Worker entry. The configuration is validated at global scope: with invalid configuration the
// Worker never loads, so no request is served (D-058).
import { env } from 'cloudflare:workers';
import { createApp } from './app.ts';
import { loadConfig } from './platform/config/load.ts';
import { createLogger } from './platform/observability/logger.ts';

const config = loadConfig(env, createLogger({ minLevel: 'info' }));

export default createApp(config);
