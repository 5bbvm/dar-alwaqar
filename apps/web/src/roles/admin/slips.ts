// The login slips of this visit (T1.3a, D-125). A temporary password reaches the browser once, so the slips
// live in the admin's shell, where no page change loses them, and in memory only: never in the query cache,
// the address or storage. Signing out, or a session that ends, removes them with the shell.
import type { ApiResult, Schemas } from '../../platform/api/client.ts';

export interface Slip extends Pick<Schemas['AccountSlip'], 'personId' | 'fullName'> {
  readonly loginCode: string;
  readonly temporaryPassword: string;
  readonly printed: boolean;
}

export interface SlipState {
  readonly slips: readonly Slip[];
  /** A request that may bring a password is on its way: leaving now would lose it. */
  readonly sending: boolean;
}

export interface SlipStore {
  readonly get: () => SlipState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Sends a request that answers with a slip, and keeps the slip before anything else sees the answer. */
  readonly receive: (
    send: () => Promise<ApiResult<Schemas['AccountSlip']>>,
  ) => Promise<ApiResult<Schemas['AccountSlip']>>;
  readonly markPrinted: (personIds: readonly string[]) => void;
  readonly clear: () => void;
  /** Resolves once no request is on its way. */
  readonly settled: () => Promise<void>;
}

const EMPTY: SlipState = { slips: [], sending: false };

export const unprinted = (state: SlipState): number =>
  state.slips.filter((slip) => !slip.printed).length;

/** Whether leaving now could lose a password nobody has on paper. */
export const atRisk = (state: SlipState): boolean => state.sending || unprinted(state) > 0;

export function createSlipStore(): SlipStore {
  let state = EMPTY;
  let running: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const set = (next: SlipState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    receive: async (send) => {
      set({ ...state, sending: true });
      let done: () => void = () => undefined;
      running = new Promise<void>((resolve) => {
        done = resolve;
      });
      try {
        const result = await send();
        if (result.ok) {
          const { personId, fullName, loginCode, temporaryPassword } = result.data;
          // A newer password for the same person replaces the slip that no longer works.
          const others = state.slips.filter((slip) => slip.personId !== personId);
          const slip = { personId, fullName, loginCode, temporaryPassword, printed: false };
          set({ slips: [...others, slip], sending: false });
        }
        return result;
      } finally {
        if (state.sending) set({ ...state, sending: false });
        done();
      }
    },
    markPrinted: (personIds) =>
      set({
        ...state,
        slips: state.slips.map((slip) =>
          personIds.includes(slip.personId) ? { ...slip, printed: true } : slip,
        ),
      }),
    clear: () => set({ ...state, slips: [] }),
    settled: async () => {
      await running;
    },
  };
}
