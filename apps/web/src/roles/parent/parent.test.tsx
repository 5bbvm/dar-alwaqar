// The parent's inbox in the real layout, over a fake fetch (T3.1, screen 11): what each notice says, when the bell
// has its dot, and that only what was shown is marked. Synthetic data.
import { centerTime } from '@dar-alwaqar/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, type Schemas } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createBrowserHistory } from '../../platform/router/router.ts';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { fakePush } from '../../testing/push.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import { titleOf } from './inbox.tsx';
import ParentLayout from './layout.tsx';
import { inboxStrings as text } from './strings.ts';

type Inbox = Schemas['Inbox'];
type Notice = Inbox['notices'][number];

const TODAY = '2027-01-04';
const NOW = centerTime(TODAY, 1100);
const noticeId = (n: number): string => n.toString(16).padStart(32, '0');
const notice = (n: number, change: Partial<Notice> = {}): Notice => ({
  noticeId: noticeId(n),
  kind: 'absent',
  studentId: 'a'.repeat(32),
  studentName: `طالب تجريبي ${n}`,
  studentGender: 'male',
  sectionName: 'شعبة تجريبية',
  heldOn: TODAY,
  startsMinute: 960,
  at: NOW,
  seen: false,
  ...change,
});
const inbox = (notices: Notice[], change: Partial<Inbox> = {}): Inbox => ({
  notices,
  next: null,
  unseen: notices.some(({ seen }) => !seen),
  ...change,
});

type Answer = () => Response | Promise<Response>;
const json =
  (data: unknown): Answer =>
  () =>
    Response.json(data);
const offline: Answer = () => {
  throw new TypeError('Failed to fetch');
};
let answers: Map<string, Answer>;
let sent: { readonly call: string; readonly body: unknown }[];
const reads = () => sent.filter(({ call }) => call.startsWith(READ));
const marks = () => sent.filter(({ call }) => call === MARK).map(({ body }) => body);
const NO_CENTER = { contactPhone: null, groupLink: null };
const READ = 'GET /api/inbox';
const MARK = 'POST /api/inbox/seen';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  sent = [];
  answers = new Map([
    [READ, json(inbox([notice(1), notice(2, { seen: true })]))],
    [MARK, json({ unseen: false })],
    ['GET /api/parent/children', json({ children: [], center: NO_CENTER })],
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function open(path: string) {
  window.history.replaceState(null, '', path);
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname, search } = new URL(asked.url);
    const call = `${asked.method} ${pathname}${search}`;
    sent.push({ call, body: asked.method === 'GET' ? undefined : await asked.json() });
    const answer = answers.get(call);
    if (answer === undefined) throw new Error(`No answer for ${call}`);
    return answer();
  }) as typeof fetch);
  render(
    <ToastProvider>
      <RouterProvider history={createBrowserHistory()}>
        <ParentLayout
          user={{
            personId: 'b'.repeat(32),
            fullName: 'ولي أمر تجريبي',
            gender: 'male',
            activeRole: 'parent',
            roles: ['parent'],
            mustChangePassword: false,
          }}
          api={{ ...fakeApi(), request }}
          onSignOut={async () => null}
          onSwitchRole={async () => null}
          onChunkFailure={() => true}
          holdUpdates={() => () => undefined}
          onLoaded={() => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  await act(async () => undefined);
}
/** An answer that waits until the test lets it go. */
function held() {
  let resolveIt: (response: Response) => void = () => undefined;
  const waiting = new Promise<Response>((resolve) => {
    resolveIt = resolve;
  });
  return {
    answer: () => waiting,
    release: (data: unknown) =>
      act(async () => {
        resolveIt(Response.json(data));
        await new Promise((done) => setTimeout(done, 20));
      }),
  };
}
const main = () => within(screen.getByRole('main'));
const rows = () => main().getAllByRole('listitem');
const dot = () => screen.queryByText(strings.shell.newNotifications) !== null;
const click = (element: Element) =>
  act(async () => {
    fireEvent.click(element);
  });
const goHome = () => click(screen.getAllByRole('link', { name: strings.tabs.home })[0] as Element);
const openInbox = () => click(screen.getByRole('link', { name: strings.shell.notifications }));
const comeBack = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
const plain = (words: string | null) => words?.replaceAll(/[\u2066-\u2069]/g, '');

describe('the words of a notice', () => {
  it.each([
    [{}, 'زيد غائب اليوم'],
    [{ studentGender: 'female' }, 'زيد غائبة اليوم'],
    [{ kind: 'present', heldOn: '2027-01-03' }, 'زيد حاضر'],
    [{ kind: 'late', studentGender: 'female' }, 'زيد متأخرة اليوم'],
    [{ kind: 'excused' }, 'زيد معذور اليوم'],
    [{ kind: 'corrected_present' }, 'تصحيح: زيد حاضر'],
    [{ kind: 'corrected_late' }, 'تصحيح: زيد متأخر'],
    [{ kind: 'corrected_absent', studentGender: 'female' }, 'تصحيح: زيد غائبة'],
    [{ kind: 'corrected_excused' }, 'تصحيح: زيد معذور'],
    [{ kind: 'evaluation' }, 'تقييم جديد: زيد'],
  ] as const)('%j: %s', (change, words) => {
    expect(plain(titleOf(notice(1, { studentName: 'زيد', ...change })))).toBe(words);
  });
});

describe('the bell', () => {
  it('has its dot from the start, and marks nothing before the page is opened', async () => {
    await open('/');
    await waitFor(() => expect(dot()).toBe(true));
    expect(marks()).toEqual([]);
  });

  it('has no dot when everything was seen', async () => {
    answers.set(READ, json(inbox([notice(1, { seen: true })])));
    await open('/');
    expect(dot()).toBe(false);
  });

  it('looks again when the app comes back to the front, and keeps what it had without an answer', async () => {
    answers.set(READ, json(inbox([])));
    await open('/');
    expect(dot()).toBe(false);
    answers.set(READ, json(inbox([notice(1)])));
    await comeBack();
    expect(dot()).toBe(true);
    answers.set(READ, offline);
    await comeBack();
    expect(reads()).toHaveLength(3);
    expect(dot()).toBe(true);
  });
});

describe('the page', () => {
  it('names the class, marks exactly the new ones that were shown, and keeps them marked as new', async () => {
    await open('/');
    await openInbox();
    await waitFor(() => expect(marks()).toEqual([{ noticeIds: [noticeId(1)] }]));
    expect(dot()).toBe(false);
    const [first, second] = rows().map((row) => plain(row.textContent));
    expect(first).toContain(text.unread);
    expect(first).toContain('شعبة تجريبية · الاثنين 4 كانون الثاني 2027، 16:00');
    expect(second).not.toContain(text.unread);
    expect(main().getByText(text.kept)).toBeTruthy();
    const { violations } = await axe.run(screen.getByRole('main'));
    expect(violations).toEqual([]);
  });

  it('reads again before it marks: an old copy may not know a newer notice', async () => {
    await open('/');
    answers.set(READ, json(inbox([notice(3), notice(1)])));
    await openInbox();
    await waitFor(() => expect(marks()).toEqual([{ noticeIds: [noticeId(3), noticeId(1)] }]));
  });

  it('keeps the dot while older ones were not shown', async () => {
    answers.set(MARK, json({ unseen: true }));
    await open('/inbox');
    await waitFor(() => expect(marks()).toHaveLength(1));
    expect(dot()).toBe(true);
  });

  it('keeps the dot when the mark did not arrive, and sends it on the next visit', async () => {
    answers.set(MARK, offline);
    await open('/inbox');
    await waitFor(() => expect(marks()).toHaveLength(1));
    expect(dot()).toBe(true);
    expect(main().queryByRole('alert')).toBeNull();
    answers.set(MARK, json({ unseen: false }));
    await goHome();
    await openInbox();
    await waitFor(() => expect(marks()).toHaveLength(2));
    await waitFor(() => expect(dot()).toBe(false));
  });

  it('adds older ones below, marks those too, and stays there when the app comes back', async () => {
    const page = Array.from({ length: 30 }, (_, n) => notice(n + 1, { seen: true }));
    answers.set(READ, json(inbox(page, { next: 'next-1', unseen: true })));
    answers.set(`${READ}?before=next-1`, offline);
    await open('/inbox');
    await waitFor(() => expect(rows()).toHaveLength(30));
    const older = () => main().queryByRole('button', { name: text.older });
    await click(older() as Element);
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    expect(rows()).toHaveLength(30);
    answers.set(`${READ}?before=next-1`, json(inbox([notice(31)])));
    older()?.focus();
    await click(older() as Element);
    expect(rows()).toHaveLength(31);
    expect(main().queryByRole('alert')).toBeNull();
    expect(older()).toBeNull();
    await waitFor(() => expect(marks()).toEqual([{ noticeIds: [noticeId(31)] }]));
    // The button is gone: the focus is on the first one that came.
    expect(document.activeElement).toBe(rows()[30]);
    // Something new comes on top; the older ones stay below it, and so does what this visit has marked.
    answers.set(READ, json(inbox([notice(40), ...page.slice(0, 29)], { next: 'next-2' })));
    await comeBack();
    expect(rows()).toHaveLength(32);
    expect(rows()[0]?.textContent).toContain('40');
    expect(rows()[31]?.textContent).toContain(text.unread);
    expect(marks().at(-1)).toEqual({ noticeIds: [noticeId(40)] });
    expect(older()).toBeNull();
  });

  it('still looks for news at home after older ones were read (M1)', async () => {
    const page = Array.from({ length: 30 }, (_, n) => notice(n + 1, { seen: true }));
    answers.set(READ, json(inbox(page, { next: 'next-1' })));
    answers.set(`${READ}?before=next-1`, json(inbox([notice(31, { seen: true })])));
    await open('/inbox');
    await click(main().getByRole('button', { name: text.older }));
    await goHome();
    expect(dot()).toBe(false);
    answers.set(READ, json(inbox([notice(40), ...page.slice(0, 29)], { next: 'next-2' })));
    await comeBack();
    expect(dot()).toBe(true);
  });

  it('keeps the notices and the dot when it is opened without a connection, and marks nothing (M2)', async () => {
    await open('/');
    answers.set(READ, offline);
    await openInbox();
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    expect(rows()).toHaveLength(2);
    expect(dot()).toBe(true);
    await goHome();
    expect(dot()).toBe(true);
    expect(marks()).toEqual([]);
    await openInbox();
    answers.set(READ, json(inbox([notice(1)])));
    await click(main().getByRole('button', { name: strings.errors.retry }));
    expect(main().queryByRole('alert')).toBeNull();
    expect(marks()).toEqual([{ noticeIds: [noticeId(1)] }]);
  });

  it('keeps what is new on the page until it is left, whatever a later read says', async () => {
    await open('/inbox');
    answers.set(READ, json(inbox([notice(1, { seen: true })])));
    await comeBack();
    expect(rows()[0]?.textContent).toContain(text.unread);
    await goHome();
    await openInbox();
    expect(rows()[0]?.textContent).not.toContain(text.unread);
    expect(marks()).toHaveLength(1);
  });

  it('remembers what was marked when the next visit has no connection', async () => {
    await open('/inbox');
    expect(marks()).toHaveLength(1);
    await goHome();
    answers.set(READ, offline);
    await openInbox();
    expect(rows()[0]?.textContent).not.toContain(text.unread);
    expect(dot()).toBe(false);
  });

  it('believes the newest read and the newest mark, whatever arrives last', async () => {
    const [firstMark, firstRead] = [held(), held()];
    answers.set(MARK, firstMark.answer);
    await open('/inbox');
    answers.set(MARK, json({ unseen: false }));
    answers.set(READ, firstRead.answer);
    await comeBack();
    answers.set(READ, json(inbox([notice(3), notice(1)])));
    await comeBack();
    expect(marks()).toHaveLength(2);
    expect(dot()).toBe(false);
    await firstMark.release({ unseen: true });
    await firstRead.release(inbox([notice(1)]));
    expect(dot()).toBe(false);
    expect(rows()).toHaveLength(2);
  });

  it('keeps no list of an earlier visit, and marks nothing twice (L5)', async () => {
    const page = Array.from({ length: 30 }, (_, n) => notice(n + 1));
    answers.set(READ, json(inbox(page, { next: 'next-1' })));
    answers.set(`${READ}?before=next-1`, json(inbox([notice(31)])));
    await open('/inbox');
    await click(main().getByRole('button', { name: text.older }));
    expect(marks()).toHaveLength(2);
    await goHome();
    answers.set(READ, offline);
    await openInbox();
    expect(rows()).toHaveLength(31);
    const seen = page.slice(0, 29).map((old) => ({ ...old, seen: true }));
    answers.set(READ, json(inbox([notice(40), ...seen], { next: 'next-2' })));
    await comeBack();
    expect(rows()).toHaveLength(30);
    expect(marks().slice(2)).toEqual([{ noticeIds: [noticeId(40)] }]);
  });

  it('marks no more at once than the server takes', async () => {
    const pageFrom = (first: number) => Array.from({ length: 30 }, (_, n) => notice(first + n));
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    answers.set(READ, json(inbox(pageFrom(1), { next: 'next-1' })));
    answers.set(`${READ}?before=next-1`, json(inbox(pageFrom(31))));
    await open('/inbox');
    await click(main().getByRole('button', { name: text.older }));
    expect(marks()).toEqual([]);
    state.mockRestore();
    await comeBack();
    const ids = (first: number) => ({ noticeIds: pageFrom(first).map((one) => one.noticeId) });
    expect(marks()).toEqual([ids(1), ids(31)]);
  });

  it('keeps the dot for a notice that came while a mark was on its way', async () => {
    const marking = held();
    answers.set(MARK, marking.answer);
    await open('/inbox');
    await goHome();
    answers.set(READ, json(inbox([notice(3), notice(1)])));
    await comeBack();
    await marking.release({ unseen: false });
    expect(dot()).toBe(true);
  });

  it('marks nothing while the app is in the background', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await open('/inbox');
    expect(rows()).toHaveLength(2);
    expect(marks()).toEqual([]);
    state.mockRestore();
    await comeBack();
    expect(marks()).toEqual([{ noticeIds: [noticeId(1)] }]);
  });

  it('loses no new notice to an older page that answers late', async () => {
    const page = Array.from({ length: 30 }, (_, n) => notice(n + 1, { seen: true }));
    answers.set(READ, json(inbox(page, { next: 'next-1' })));
    const late = held();
    answers.set(`${READ}?before=next-1`, late.answer);
    await open('/inbox');
    await click(main().getByRole('button', { name: text.older }));
    answers.set(READ, json(inbox([notice(40), ...page.slice(0, 29)], { next: 'next-2' })));
    await comeBack();
    await late.release(inbox([notice(31, { seen: true })]));
    expect(rows()).toHaveLength(32);
    expect(rows()[0]?.textContent).toContain('40');
    expect(rows()[31]?.textContent).toContain('31');
  });

  it('drops a late older page that no longer fits below the list', async () => {
    const pageFrom = (first: number) =>
      Array.from({ length: 30 }, (_, n) => notice(first + n, { seen: true }));
    answers.set(READ, json(inbox(pageFrom(1), { next: 'next-1' })));
    const late = held();
    answers.set(`${READ}?before=next-1`, late.answer);
    await open('/inbox');
    await click(main().getByRole('button', { name: text.older }));
    answers.set(READ, json(inbox(pageFrom(51), { next: 'next-2' })));
    await comeBack();
    await late.release(inbox([notice(31, { seen: true })]));
    expect(rows()).toHaveLength(30);
    expect(main().getByRole('button', { name: text.older })).toBeTruthy();
  });

  it('offers no older ones before the page has read again', async () => {
    const page = Array.from({ length: 30 }, (_, n) => notice(n + 1, { seen: true }));
    answers.set(READ, json(inbox(page, { next: 'next-1' })));
    await open('/');
    const opening = held();
    answers.set(READ, opening.answer);
    await openInbox();
    const older = main().getByRole('button', { name: text.older });
    expect(older.getAttribute('aria-disabled')).toBe('true');
    await opening.release(inbox(page, { next: 'next-1' }));
    expect(older.getAttribute('aria-disabled')).toBeNull();
  });

  it('believes a stored mark over a read that began before it', async () => {
    const marking = held();
    answers.set(MARK, marking.answer);
    await open('/inbox');
    const early = held();
    answers.set(READ, early.answer);
    await comeBack();
    await marking.release({ unseen: false });
    expect(dot()).toBe(false);
    await early.release(inbox([notice(1), notice(2, { seen: true })]));
    expect(dot()).toBe(false);
    expect(marks()).toHaveLength(1);
  });

  it('says that there is nothing yet, and offers a retry after a failure', async () => {
    answers.set(READ, offline);
    await open('/inbox');
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    answers.set(READ, json(inbox([])));
    await click(main().getByRole('button', { name: strings.errors.retry }));
    expect(main().getByText(strings.shell.notificationsEmpty)).toBeTruthy();
    expect(marks()).toEqual([]);
  });
});
