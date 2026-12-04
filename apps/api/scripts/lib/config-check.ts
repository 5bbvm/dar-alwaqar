// Checks each Wrangler environment's resolved configuration (D-058, D-060, D-033): its vars pass
// the runtime schema, and the settings that do not inherit are present in every environment.
import { ConfigError, parseConfig } from '../../src/platform/config/schema.ts';

/** The parts of wrangler's resolved configuration this check reads. */
export interface ResolvedWorkerConfig {
  readonly vars: Readonly<Record<string, unknown>>;
  readonly send_metrics?: boolean | undefined;
  readonly limits?: { readonly cpu_ms?: number | undefined } | undefined;
  readonly observability?:
    | {
        readonly enabled?: boolean | undefined;
        readonly logs?: { readonly invocation_logs?: boolean | undefined } | undefined;
      }
    | undefined;
}

export function configProblems(config: ResolvedWorkerConfig): string[] {
  const problems: string[] = [];
  try {
    parseConfig(config.vars);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    problems.push(`vars: ${error.message}`);
  }
  if (config.send_metrics !== false) problems.push('send_metrics must be false');
  if (config.limits?.cpu_ms === undefined) problems.push('limits.cpu_ms must be set (D-033)');
  if (config.observability?.enabled !== true) problems.push('observability.enabled must be true');
  if (config.observability?.logs?.invocation_logs !== false) {
    problems.push('observability.logs.invocation_logs must be false (D-060)');
  }
  return problems;
}
