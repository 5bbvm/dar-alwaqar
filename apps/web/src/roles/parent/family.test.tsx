// The parent's three pages in the real layout, over a fake fetch (T3.3, screens 9, 10 and 12): what each says about a
// child, that nothing of one child is shown under another's name, and that a failure takes nothing away. Synthetic data.
import { addDays, centerTime } from '@dar-alwaqar/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, type Schemas } from '../../platform/api/client.ts';
import { weekdayAndDay } from '../../platform/i18n/days.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createBrowserHistory } from '../../platform/router/router.ts';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { fakePush } from '../../testing/push.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import ParentLayout from './layout.tsx';
import { inboxStrings, pushCardStrings, familyStrings as text } from './strings.ts';

type Child = Schemas['Child'];
type Entry = Schemas['RecordEntry'];

const TODAY = '2027-01-04';
const NOW = centerTime(TODAY, 1100);
const [AHMAD, ZAID] = ['a'.repeat(32), 'b'.repeat(32)];
const SECTION = 'شعبة تجريبية';
const [GOOD, , , WEAK] = text.grades;

const evaluation = (change: Partial<NonNullable<Entry['evaluation']>> = {}) => ({
  memorization: 1,
  tajweed: null,
  behavior: 4,
  note: 'ملاحظة تجريبية\nفي سطرين',
  noteUnavailable: false,
  ...change,
});
const entry = (n: number, change: Partial<Entry> = {}): Entry => ({
  sessionId: n.toString(16).padStart(32, '0'),
  sectionName: SECTION,
  heldOn: addDays(TODAY, -n),
  startsMinute: 960,
  status: 'present',
  evaluation: null,
  ...change,
});
const child = (change: Partial<Child> = {}): Child => ({
  studentId: AHMAD,
  fullName: 'أحمد تجريبي',
  gender: 'male',
  section: { name: SECTION, groupLink: 'https://example.com/section' },
  last: entry(0, { evaluation: evaluation() }),
  next: { sectionName: SECTION, heldOn: addDays(TODAY, 2), startsMinute: 960, endsMinute: 1050 },
  assignment: { text: 'واجب تجريبي', givenAt: NOW },
  ...change,
});
const zaid = (change: Partial<Child> = {}) =>
  child({
    studentId: ZAID,
    fullName: 'سارة تجريبي',
    gender: 'female',
    last: entry(1, { status: 'absent' }),
    next: null,
    assignment: null,
    ...change,
  });
const CENTER = { contactPhone: '+96265550100', groupLink: 'https://example.com/center' };

type Answer = () => Response | Promise<Response>;
const json =
  (data: unknown): Answer =>
  () =>
    Response.json(data);
const offline: Answer = () => {
  throw new TypeError('Failed to fetch');
};
const FAMILY = 'GET /api/parent/children';
const record = (id: string, before = '') =>
  `${FAMILY}/${id}/history${before && `?before=${before}`}`;
const family = (children: Child[], center: Schemas['Children']['center'] = CENTER) =>
  json({ children, center });
let answers: Map<string, Answer>;
let calls: string[];

// The record's own chunk: loaded before, so that no test waits for it.
beforeAll(async () => void (await import('./record-page.tsx')));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  calls = [];
  answers = new Map([
    ['GET /api/inbox', json({ notices: [], next: null, unseen: false })],
    [FAMILY, family([child()])],
    [record(AHMAD), json({ sessions: [entry(0), entry(1, { status: 'late' })], next: null })],
    [record(ZAID), json({ sessions: [entry(2, { status: 'absent' })], next: null })],
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
async function open(path = '/', push = fakePush()) {
  window.history.replaceState(null, '', path);
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname, search } = new URL(asked.url);
    const call = `${asked.method} ${pathname}${search}`;
    calls.push(call);
    const answer = answers.get(call);
    if (answer === undefined) throw new Error(`No answer for ${call}`);
    return answer();
  }) as typeof fetch);
  render(
    <ToastProvider>
      <RouterProvider history={createBrowserHistory()}>
        <ParentLayout
          user={{
            personId: 'c'.repeat(32),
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
          push={push}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await settle();
}
const main = () => within(screen.getByRole('main'));
const card = (name: string) => within(main().getByRole('region', { name }));
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
};
const tab = (name: string) => click(screen.getAllByRole('link', { name })[0] as Element);
const pick = (name: string) => click(main().getByRole('button', { name }));
const comeBack = async () => {
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
};
const accessible = async () =>
  expect((await axe.run(screen.getByRole('main'))).violations).toEqual([]);

describe('the home', () => {
  it('shows the newest class with its grades and note, the assignment and the next class', async () => {
    await open();
    expect(main().getByText('أحمد تجريبي')).toBeTruthy();
    expect(main().queryByRole('group', { name: text.children })).toBeNull();
    const last = card(text.last);
    expect(last.getByText('حاضر')).toBeTruthy();
    expect(last.getByText(new RegExp(`^${weekdayAndDay(TODAY)} ·`))).toBeTruthy();
    expect(screen.getByRole('main').textContent).toContain(`الحفظ: ${GOOD} · السلوك: ${WEAK}`);
    expect(last.getByText(/ملاحظة تجريبية\s+في سطرين/)).toBeTruthy();
    expect(card(text.assignment).getByText('واجب تجريبي')).toBeTruthy();
    expect(card(text.assignment).getByText(text.since(weekdayAndDay(TODAY)))).toBeTruthy();
    expect(card(text.next).getByText(`${weekdayAndDay(addDays(TODAY, 2))}، 16:00`)).toBeTruthy();
    await accessible();
  });

  it('shows the other child when it is chosen, in words that agree with her, and keeps the choice', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    await open();
    await pick('سارة تجريبي');
    expect(card(text.last).getByText('غائبة')).toBeTruthy();
    expect(card(text.last).queryByText(text.noEvaluation)).toBeNull();
    expect(card(text.assignment).getByText(text.noAssignment)).toBeTruthy();
    expect(card(text.next).getByText(text.noNext)).toBeTruthy();
    expect(main().queryByText('واجب تجريبي')).toBeNull();
    await accessible();
    await tab(strings.tabs.record);
    expect(calls).toContain(record(ZAID));
    expect(calls).not.toContain(record(AHMAD));
    expect(main().getByRole('button', { name: 'سارة تجريبي' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('says what is missing: no class yet, no evaluation, and texts that cannot be read', async () => {
    answers.set(FAMILY, family([child({ last: null })]));
    await open();
    expect(card(text.last).getByText(text.noLast)).toBeTruthy();
    answers.set(FAMILY, family([child({ last: entry(0) })]));
    await comeBack();
    expect(card(text.last).getByText(text.noEvaluation)).toBeTruthy();
    const unreadable = evaluation({ note: null, noteUnavailable: true });
    answers.set(
      FAMILY,
      family([
        child({
          last: entry(0, { evaluation: unreadable }),
          assignment: { text: null, givenAt: NOW },
        }),
      ]),
    );
    await comeBack();
    expect(card(text.last).getByText(text.noteUnavailable)).toBeTruthy();
    expect(card(text.assignment).getByText(text.assignmentUnavailable)).toBeTruthy();
  });

  it('tells a parent without children whom to ask', async () => {
    answers.set(FAMILY, family([]));
    await open();
    expect(main().getByText(text.noChildren)).toBeTruthy();
  });

  it('offers a retry, and keeps what it had when a later read fails', async () => {
    answers.set(FAMILY, offline);
    await open();
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    answers.set(FAMILY, family([child()]));
    await pick(strings.errors.retry);
    expect(main().queryByRole('alert')).toBeNull();
    answers.set(FAMILY, offline);
    await comeBack();
    expect(main().getByRole('alert')).toBeTruthy();
    expect(card(text.assignment).getByText('واجب تجريبي')).toBeTruthy();
  });

  it('drops a child who was unlinked meanwhile, and shows the other', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    await open();
    await pick('سارة تجريبي');
    answers.set(FAMILY, family([child()]));
    await comeBack();
    expect(main().queryByText('سارة تجريبي')).toBeNull();
    expect(main().getByText('واجب تجريبي')).toBeTruthy();
  });
});

describe('the record', () => {
  const rows = () => main().getAllByRole('listitem');

  it('lists the classes, adds older ones below, and moves the focus to them', async () => {
    answers.set(record(AHMAD), json({ sessions: [entry(0), entry(1)], next: 'next-1' }));
    answers.set(record(AHMAD, 'next-1'), offline);
    await open('/record');
    expect(rows()).toHaveLength(2);
    await accessible();
    const older = () => main().queryByRole('button', { name: inboxStrings.older });
    await click(older() as Element);
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    expect(rows()).toHaveLength(2);
    answers.set(record(AHMAD, 'next-1'), json({ sessions: [entry(2)], next: null }));
    older()?.focus();
    await click(older() as Element);
    expect(rows()).toHaveLength(3);
    expect(older()).toBeNull();
    expect(main().queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(rows()[2]);
  });

  it('never shows the classes of one child under the name of another', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    let release: (response: Response) => void = () => undefined;
    answers.set(
      record(AHMAD),
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await open('/record');
    await pick('سارة تجريبي');
    expect(rows()).toHaveLength(1);
    release(Response.json({ sessions: [entry(0), entry(1)], next: null }));
    await settle();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.textContent).toContain('غائبة');
  });

  it('shows nothing of the child before, while the answer for the other is awaited', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    await open('/record');
    expect(rows()).toHaveLength(2);
    answers.set(record(ZAID), () => new Promise(() => undefined));
    await pick('سارة تجريبي');
    expect(main().queryAllByRole('listitem')).toHaveLength(0);
  });

  it('is read again when the app comes back, and keeps the older ones and what it had', async () => {
    const page = [entry(1), entry(2)];
    answers.set(record(AHMAD), json({ sessions: page, next: 'next-1' }));
    answers.set(record(AHMAD, 'next-1'), json({ sessions: [entry(3)], next: null }));
    await open('/record');
    await pick(inboxStrings.older);
    expect(rows()).toHaveLength(3);
    const corrected = entry(1, { status: 'excused' });
    answers.set(record(AHMAD), json({ sessions: [entry(0), corrected], next: 'next-2' }));
    await comeBack();
    expect(rows()).toHaveLength(4);
    expect(rows()[1]?.textContent).toContain('معذور');
    answers.set(record(AHMAD), offline);
    await comeBack();
    expect(rows()).toHaveLength(4);
    expect(main().getByRole('alert')).toBeTruthy();
  });

  it('says once that there is no connection, and one retry reads both again', async () => {
    await open('/record');
    answers.set(FAMILY, offline);
    answers.set(record(AHMAD), offline);
    await comeBack();
    expect(main().getAllByRole('alert')).toHaveLength(1);
    expect(rows()).toHaveLength(2);
    answers.set(FAMILY, family([child()]));
    answers.set(record(AHMAD), json({ sessions: [entry(0)], next: null }));
    await pick(strings.errors.retry);
    expect(main().queryByRole('alert')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('lets the child go when the record says that they are not theirs any more', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    answers.set(record(AHMAD), json({ sessions: [entry(0)], next: 'next-1' }));
    await open('/record');
    answers.set(FAMILY, family([zaid()]));
    answers.set(record(AHMAD, 'next-1'), () =>
      Response.json(
        {
          type: 'about:blank',
          title: 't',
          status: 404,
          code: 'not_found',
          requestId: 'r'.repeat(32),
        },
        { status: 404, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    await pick(inboxStrings.older);
    expect(main().queryByText('أحمد تجريبي')).toBeNull();
    expect(rows()[0]?.textContent).toContain('غائبة');
  });

  it('says that there is nothing yet, and offers a retry', async () => {
    answers.set(record(AHMAD), offline);
    await open('/record');
    main().getByRole('button', { name: strings.errors.retry }).focus();
    answers.set(record(AHMAD), json({ sessions: [], next: null }));
    await pick(strings.errors.retry);
    expect(main().getByText(text.noLast)).toBeTruthy();
    // The button is gone: the focus is on the page's heading.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });
});

describe('contact', () => {
  const link = (name: string) => main().getByRole('link', { name });
  /** Of the sections' cards. */
  const titles = () =>
    main()
      .getAllByRole('heading', { level: 2 })
      .map((title) => title.textContent?.replaceAll(/[\u2066-\u2069]/g, ''))
      .filter((title) => title !== text.center);

  it('calls the center, and opens the groups without telling them where from', async () => {
    answers.set(FAMILY, family([child(), zaid()]));
    await open('/contact');
    expect(link(text.call).getAttribute('href')).toBe('tel:+96265550100');
    for (const [name, href] of [
      [text.centerGroup, 'https://example.com/center'],
      [text.sectionGroup, 'https://example.com/section'],
    ] as const) {
      expect(link(name).getAttribute('href')).toBe(href);
      expect(link(name).getAttribute('rel')).toBe('noopener noreferrer');
      expect(link(name).getAttribute('target')).toBe('_blank');
    }
    // Siblings of one section share its card.
    expect(titles()).toEqual([`${SECTION} · أحمد تجريبي، سارة تجريبي`]);
    await accessible();
  });

  it('names each child under their own section, when two sections share a link', async () => {
    const other = { name: 'شعبة تجريبية 2', groupLink: 'https://example.com/section' };
    answers.set(FAMILY, family([child(), zaid({ section: other })]));
    await open('/contact');
    expect(titles()).toEqual([`${SECTION} · أحمد تجريبي`, 'شعبة تجريبية 2 · سارة تجريبي']);
  });

  it('shows only what there is', async () => {
    answers.set(
      FAMILY,
      family([child({ section: { name: SECTION, groupLink: null } })], {
        contactPhone: null,
        groupLink: 'https://example.com/center',
      }),
    );
    await open('/contact');
    expect(main().queryByRole('link', { name: text.call })).toBeNull();
    expect(main().queryByRole('link', { name: text.sectionGroup })).toBeNull();
    answers.set(FAMILY, family([child()], { contactPhone: null, groupLink: null }));
    await comeBack();
    expect(link(text.sectionGroup)).toBeTruthy();
    expect(main().queryByText(text.noContact)).toBeNull();
    answers.set(FAMILY, family([zaid({ section: null })], { contactPhone: null, groupLink: null }));
    await comeBack();
    expect(main().getByText(text.noContact)).toBeTruthy();
  });
});

it('offers the notifications on the home only (T3.2)', async () => {
  const push = () => fakePush({ permission: vi.fn(() => 'default') });
  const title = { name: pushCardStrings.title };
  await open('/', push());
  expect(screen.getByRole('heading', title)).toBeDefined();
  cleanup();
  await open('/contact', push());
  expect(screen.queryByRole('heading', title)).toBeNull();
});
