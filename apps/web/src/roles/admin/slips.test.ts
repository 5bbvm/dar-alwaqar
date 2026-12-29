// The slip store (T1.3a, D-125): a password that arrived is never lost to a busy or failed request.
import { describe, expect, it } from 'vitest';
import type { ApiResult, Schemas } from '../../platform/api/client.ts';
import { atRisk, createSlipStore, unprinted } from './slips.ts';

type Answer = ApiResult<Schemas['AccountSlip']>;
const answer = (n: number, temporaryPassword = `aaaa-bbbb-000${n}`): Answer => ({
  ok: true,
  data: {
    personId: String(n).repeat(32),
    fullName: `ولي أمر ${n}`,
    loginCode: '48217360',
    temporaryPassword,
    expiresAt: 0,
  },
});

describe('the slip store', () => {
  it('is at risk from the request on, and until the slip is printed', async () => {
    const store = createSlipStore();
    let arrive: (value: Answer) => void = () => undefined;
    expect(atRisk(store.get())).toBe(false);
    const sent = store.receive(() => new Promise((resolve) => (arrive = resolve)));
    expect(atRisk(store.get())).toBe(true);
    const settled = store.settled().then(() => unprinted(store.get()));
    arrive(answer(1));
    await sent;
    // Whoever waited for the request sees its slip, never the moment before it.
    expect(await settled).toBe(1);
    expect(store.get().sending).toBe(false);
    store.markPrinted(['1'.repeat(32)]);
    expect(atRisk(store.get())).toBe(false);
    expect(store.get().slips).toHaveLength(1);
  });

  it('is free again after a refusal or a broken request', async () => {
    const store = createSlipStore();
    await store.receive(async () => ({ ok: false, failure: { kind: 'network' } }));
    expect(store.get()).toEqual({ person: null, slips: [], sending: false, codes: [] });
    await expect(store.receive(() => Promise.reject(new Error('broken')))).rejects.toThrow(
      'broken',
    );
    expect(atRisk(store.get())).toBe(false);
    await store.settled();
  });

  it('keeps one slip per person, the newest, and forgets all when cleared', async () => {
    const store = createSlipStore();
    await store.receive(async () => answer(1));
    store.markPrinted(['1'.repeat(32)]);
    await store.receive(async () => answer(2));
    await store.receive(async () => answer(1, 'cccc-dddd-eeee'));
    expect(store.get().slips.map((slip) => [slip.temporaryPassword, slip.printed])).toEqual([
      ['aaaa-bbbb-0002', false],
      ['cccc-dddd-eeee', false],
    ]);
    store.clear();
    expect(store.get().slips).toEqual([]);
  });

  it('keeps a setup code until it was read, whatever page the admin goes to', async () => {
    const store = createSlipStore();
    const data = { enrolmentCode: 'ABCDE', expiresAt: 0 };
    const first = { personId: '1'.repeat(32), fullName: 'عضو إدارة 1' };
    const second = { personId: '2'.repeat(32), fullName: 'عضو إدارة 2' };
    await store.reveal(first, async () => ({ ok: true, data }));
    store.departed();
    store.clear();
    expect(store.get().codes).toEqual([{ ...first, ...data }]);
    expect(atRisk(store.get())).toBe(true);
    // Another one that comes meanwhile waits, and never takes the place of the first.
    await store.reveal(second, async () => ({ ok: true, data }));
    expect(store.get().codes[0]?.fullName).toBe('عضو إدارة 1');
    store.forgetCode();
    expect(store.get().codes.map((code) => code.fullName)).toEqual(['عضو إدارة 2']);
    expect(atRisk(store.get())).toBe(true);
    store.forgetCode();
    expect(atRisk(store.get())).toBe(false);
  });

  it('keeps one setup code per person, the newest: the server ended the earlier one', async () => {
    const store = createSlipStore();
    const owner = (n: number) => ({ personId: String(n).repeat(32), fullName: 'عضو إدارة' });
    const code = (enrolmentCode: string) => async () =>
      ({ ok: true, data: { enrolmentCode, expiresAt: 0 } }) as const;
    await store.reveal(owner(1), code('FIRST'));
    // Someone else of the same name keeps theirs.
    await store.reveal(owner(2), code('OTHER'));
    await store.reveal(owner(1), code('SECOND'));
    expect(store.get().codes.map((kept) => kept.enrolmentCode)).toEqual(['OTHER', 'SECOND']);
  });

  it('stays held until the outer work ends, not only the request inside it', async () => {
    const store = createSlipStore();
    let end: () => void = () => undefined;
    const work = store.hold(async () => {
      await store.receive(async () => answer(1));
      await new Promise<void>((resolve) => (end = resolve));
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.get()).toMatchObject({ sending: true, slips: [{ printed: false }] });
    end();
    await work;
    expect(store.get().sending).toBe(false);
  });

  it('ends the form and drops what is on paper when the admin goes, never an unprinted slip', async () => {
    const store = createSlipStore();
    await store.receive(async () => answer(1));
    store.markPrinted(['1'.repeat(32)]);
    await store.receive(async () => answer(2));
    store.choose({ kind: 'parent', guardians: [], personId: '3'.repeat(32) });
    store.departed();
    expect(store.get().person).toBeNull();
    expect(store.get().slips.map((slip) => slip.personId)).toEqual(['2'.repeat(32)]);
  });
});
