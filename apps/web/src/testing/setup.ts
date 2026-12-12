// Vitest setup for the web project: unmount what each test rendered, so tests stay independent.
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// A lazy chunk's first import is transformed on demand; with the whole suite running in parallel
// that can take over a second, so `findBy*` waits up to 5 s. A passing wait still ends at once.
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
  cleanup();
});
