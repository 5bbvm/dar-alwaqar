// A database for apps built outside a request path, such as the contract build: using it is a bug,
// so every call throws (D-072).
import type { Database } from './database.ts';

const unavailable = (): never => {
  throw new Error('No database in this context.');
};

export const UNAVAILABLE_DATABASE: Database = {
  all: async () => unavailable(),
  first: async () => unavailable(),
  run: async () => unavailable(),
  snapshot: async () => unavailable(),
  commit: async () => unavailable(),
};
