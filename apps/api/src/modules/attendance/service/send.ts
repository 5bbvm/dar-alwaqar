// After a change was saved and answered: the pushes it armed go out at once (T3.2). The job sends what is left.
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { deliverDue } from '../../push/index.ts';

export const sendPushes = (deps: AppDeps, scope: RequestScope): Promise<void> =>
  deliverDue(deps, scope);
