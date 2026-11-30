/**
 * Marks a branch that the type system proves unreachable, such as the default case of an
 * exhaustive switch. If a new union member is added, the call stops compiling; if an
 * unexpected value still arrives at runtime, it throws instead of failing silently.
 */
export function assertNever(value: never, message = 'Unexpected value'): never {
  throw new Error(`${message}: ${String(value)}`);
}
