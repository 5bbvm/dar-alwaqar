// The login slips of this visit (T1.3a, D-125). A temporary password reaches the browser once, so the slips
// live in the admin's shell, where no page change loses them, and in memory only: never in the query cache,
// the address or storage. Signing out, or a session that ends, removes them with the shell.
import type { ApiResult, PeerReset, Schemas } from '../../platform/api/client.ts';
import type { NewPerson } from './people/people-api.ts';

export interface Slip extends Pick<Schemas['AccountSlip'], 'personId' | 'fullName'> {
  readonly loginCode: string;
  readonly temporaryPassword: string;
  /** An admin's setup code, handed over with the slip (T1.3c). */
  readonly enrolmentCode: string | null;
  readonly printed: boolean;
  /** A child can be added for them. */
  readonly parent: boolean;
}

/** An admin's setup code without a slip (a reset, a promotion), and whose it is. */
export interface SetupCode extends PeerReset, CodeOwner {}

/** Whose setup code it is. */
export interface CodeOwner {
  readonly personId: string;
  readonly fullName: string;
}

export interface SlipState {
  /** Who is being added now; null shows the slips. */
  readonly person: NewPerson | null;
  readonly slips: readonly Slip[];
  /** Someone is being created, from the first question to the last answer: leaving now would lose them. */
  readonly sending: boolean;
  /** The first is on screen, above every page, until «تم»; one that arrives meanwhile waits behind it. */
  readonly codes: readonly SetupCode[];
}

type AnySlip = Schemas['AccountSlip'] | Schemas['AdminSlip'];

export interface SlipStore {
  readonly get: () => SlipState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly choose: (person: NewPerson | null) => void;
  /** Keeps the admin here while `work` runs. */
  readonly hold: <T>(work: () => Promise<T>) => Promise<T>;
  /** Sends a request that answers with a slip, and keeps the slip before anything else sees the answer. */
  readonly receive: (
    send: () => Promise<ApiResult<AnySlip>>,
    parent?: boolean,
  ) => Promise<ApiResult<AnySlip>>;
  /** Sends a request that answers with a setup code, and keeps the code in the same way. */
  readonly reveal: (
    owner: CodeOwner,
    send: () => Promise<ApiResult<PeerReset>>,
  ) => Promise<ApiResult<PeerReset>>;
  /** The code on screen was read. */
  readonly forgetCode: () => void;
  readonly markPrinted: (personIds: readonly string[]) => void;
  readonly clear: () => void;
  /** The admin is on another page: the form ends, and passwords already on paper go. */
  readonly departed: () => void;
  /** Resolves once nobody is being created. */
  readonly settled: () => Promise<void>;
}

const EMPTY: SlipState = { person: null, slips: [], sending: false, codes: [] };

export const unprinted = (state: SlipState): number =>
  state.slips.filter((slip) => !slip.printed).length;

/** Whether leaving now could lose a password nobody has on paper, or a code nobody has read. */
export const atRisk = (state: SlipState): boolean =>
  state.sending || state.codes.length > 0 || unprinted(state) > 0;

export function createSlipStore(): SlipStore {
  let state = EMPTY;
  let holds = 0;
  let settled: Promise<void> = Promise.resolve();
  let settle: () => void = () => undefined;
  const listeners = new Set<() => void>();
  const set = (next: SlipState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const hold = async <T>(work: () => Promise<T>): Promise<T> => {
    holds += 1;
    if (holds === 1) {
      settled = new Promise((resolve) => {
        settle = resolve;
      });
      set({ ...state, sending: true });
    }
    try {
      return await work();
    } finally {
      holds -= 1;
      if (holds === 0) {
        set({ ...state, sending: false });
        settle();
      }
    }
  };
  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    choose: (person) => set({ ...state, person }),
    hold,
    receive: (send, parent = false) =>
      hold(async () => {
        const result = await send();
        if (result.ok) {
          const { personId, fullName, loginCode, temporaryPassword } = result.data;
          // A newer password for the same person replaces the slip that no longer works.
          const others = state.slips.filter((slip) => slip.personId !== personId);
          const enrolmentCode = 'enrolmentCode' in result.data ? result.data.enrolmentCode : null;
          const slip = {
            personId,
            fullName,
            loginCode,
            temporaryPassword,
            enrolmentCode,
            printed: false,
            parent,
          };
          set({ ...state, slips: [...others, slip] });
        }
        return result;
      }),
    reveal: ({ personId, fullName }, send) =>
      hold(async () => {
        const result = await send();
        if (result.ok) {
          // A newer code for the same person replaces the one that no longer works.
          const others = state.codes.filter((code) => code.personId !== personId);
          set({ ...state, codes: [...others, { personId, fullName, ...result.data }] });
        }
        return result;
      }),
    forgetCode: () => set({ ...state, codes: state.codes.slice(1) }),
    markPrinted: (personIds) =>
      set({
        ...state,
        slips: state.slips.map((slip) =>
          personIds.includes(slip.personId) ? { ...slip, printed: true } : slip,
        ),
      }),
    clear: () => set({ ...state, slips: [] }),
    departed: () =>
      set({ ...state, person: null, slips: state.slips.filter((slip) => !slip.printed) }),
    settled: () => settled,
  };
}
