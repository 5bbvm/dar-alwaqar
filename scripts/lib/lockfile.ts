// Lockfile source rule (D-054): every locked package must come from the registry with an integrity
// hash. A tarball URL, git repository or local directory resolution is rejected, whatever pnpm's
// own `blockExoticSubdeps` does, so an exotic source cannot slip in through a lockfile change.
const RESOLUTION = /^\s*resolution:\s*(.*)$/;
const REGISTRY_RESOLUTION = /^\{integrity: sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2}\}$/;

export interface LockfileFinding {
  readonly line: number;
  readonly resolution: string;
}

/** Returns each resolution that is not a plain registry integrity entry, with its line number. */
export function nonRegistryResolutions(lockfile: string): LockfileFinding[] {
  const findings: LockfileFinding[] = [];
  lockfile.split(/\r?\n/).forEach((text, index) => {
    const match = RESOLUTION.exec(text);
    if (match === null) return;
    const resolution = (match[1] ?? '').trim();
    if (!REGISTRY_RESOLUTION.test(resolution)) findings.push({ line: index + 1, resolution });
  });
  return findings;
}

/** Counts resolution lines, so a check can prove it actually inspected the lockfile. */
export function countResolutions(lockfile: string): number {
  return lockfile.split(/\r?\n/).filter((text) => RESOLUTION.test(text)).length;
}
