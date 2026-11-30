// How the project runs gitleaks (D-046). The binary is installed outside the repository.
export const GITLEAKS_VERSION = '8.30.1';

export type ScanMode = 'staged' | 'history' | 'dir';

const COMMON = ['--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1'];

export function isScanMode(value: string | undefined): value is ScanMode {
  return value === 'staged' || value === 'history' || value === 'dir';
}

export function gitleaksArgs(mode: ScanMode): string[] {
  switch (mode) {
    case 'staged':
      return ['git', '--pre-commit', '--staged', ...COMMON];
    case 'history':
      return ['git', ...COMMON];
    case 'dir':
      return ['dir', '.', ...COMMON];
  }
}

export function installHint(): string {
  return [
    `gitleaks ${GITLEAKS_VERSION} is required and was not found (D-046).`,
    'Install it from https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1:',
    '  1. Download the archive for your platform and gitleaks_8.30.1_checksums.txt.',
    '  2. Verify the archive SHA-256 against the checksums file.',
    '  3. Extract it outside this repository and put the folder on PATH,',
    '     or set GITLEAKS_BIN to the binary path.',
  ].join('\n');
}
