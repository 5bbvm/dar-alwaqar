// Ownership policies (D-086). A route that names a resource must declare an ownership policy; one
// that acts only on the caller's own session declares `none` with a reason. The policy's logic lives
// in the owning module, ideally as a predicate inside the resource query itself, so a foreign and a
// missing resource are one empty result from one read. `requireOwned` is the shared way to answer.
import { AppError } from './problem.ts';

/** A reference a route declares; the policy it names is enforced by the module's service. */
export interface OwnershipPolicyRef {
  readonly policy: string;
}

export const POLICY_NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

/** Creates the reference a route declares, e.g. `ownershipPolicy('records.own')`. */
export function ownershipPolicy(name: string): OwnershipPolicyRef {
  if (!POLICY_NAME.test(name)) {
    throw new Error(`An ownership policy needs a dotted lower-case name, got "${name}".`);
  }
  return Object.freeze({ policy: name });
}

/**
 * Throws the same `404 not_found` a missing resource gives, so a foreign resource cannot be told
 * apart from one that does not exist. Pass the result of the policy's predicate.
 */
export function requireOwned(allowed: boolean): void {
  if (!allowed) throw new AppError(404, 'not_found');
}
