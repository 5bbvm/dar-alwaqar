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
const reads = () => sent.filter(({ call }) => call.startsWith('GET'));
const marks = () => sent.filter(({ call }) => call === MARK).map(({ body }) => body);
const READ = 'GET /api/inbox';
const MARK = 'POST /api/inbox/seen';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  sent = [];
  answers = new Map([
    [READ, json(inbox([notice(1), notice(2, { seen: true })]))],
    [MARK, json({ unseen: false })],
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
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  await act(async () => undefined);
}
const main = () => within(screen.getByRole('main'));
const rows = () => main().getAllByRole('listitem');
const dot = () => screen.queryByText(strings.shell.newNotifications) !== null;
const click = (element: Element) =>
  act(async () => {
    fireEvent.click(element);
  });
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
    await click(screen.getAllByRole('link', { name: strings.tabs.home })[0] as Element);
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
    await click(older() as Element);
    expect(rows()).toHaveLength(31);
    expect(main().queryByRole('alert')).toBeNull();
    expect(older()).toBeNull();
    await waitFor(() => expect(marks()).toEqual([{ noticeIds: [noticeId(31)] }]));
    const before = reads().length;
    await comeBack();
    expect(reads()).toHaveLength(before);
    expect(rows()).toHaveLength(31);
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
