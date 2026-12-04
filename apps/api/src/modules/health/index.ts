import type { ApiModule } from '../../platform/http/types.ts';
import { registerHealthRoutes } from './routes.ts';

export const healthModule: ApiModule = { name: 'health', register: registerHealthRoutes };
