// The missing attendance on the admin's home, a section's previous sessions, and one session's page for an admin
// (T2.3), in the real layout over a fake network. What the page itself does is tested with the teacher's.
// Synthetic data only.
import { centerTime } from '@dar-alwaqar/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluationStrings } from '../../../features/attendance/evaluation/strings.ts';
import { attendanceStrings } from '../../../features/attendance/strings.ts';
import type { SessionAction } from '../../../features/shell/types.ts';
import { createApi, type Schemas } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { createBrowserHistory } from '../../../platform/router/router.ts';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import { calendarStrings } from '../calendar/strings.ts';
import AdminLayout from '../layout.tsx';
import { adminStrings } from '../strings.ts';
import { pastStrings as text } from './strings.ts';

type View = Schemas['SessionAttendance'];
type Past = Schemas['PastClassSessions'];
type Missing = Schemas['MissingAttendance'];

const SECTION = 'a'.repeat(32);
const DAY = '2027-01-04';
const NOW = centerTime('2027-01-20', 600);
const PAST = `/sections/${SECTION}/sessions`;
const SESSION = `${PAST}/${DAY}/960`;
const API = `/api/admin/class-sessions/${SECTION}/${DAY}/960`;
const id = (n: number): string => String(n).repeat(32);

const student = (n: number, status: View['students'][number]['status'] = null) => ({
  studentId: id(n),
  fullName: `طالب تجريبي ${n}`,
  status,
  version: status === null ? null : 1,
  evaluationVersion: null,
});
const view = (change: Partial<View> = {}): View => ({
  sectionId: SECTION,
  sectionName: 'شعبة تجريبية',
  heldOn: DAY,
  startsMinute: 960,
  endsMinute: 1050,
  state: 'open',
  opensAt: centerTime(DAY, 960),
  closesAt: centerTime(DAY, 1050) + 48 * 3_600_000,
  now: NOW,
  submittedAt: null,
  students: [student(1), student(2)],
  rosterHash: 'f'.repeat(64),
  ...change,
});
const recorded = (...statuses: View['students'][number]['status'][]): View =>
  view({
    state: 'submitted',
    submittedAt: centerTime(DAY, 1000),
    students: statuses.map((status, index) => student(index + 1, status)),
    rosterHash: null,
  });
const missing = (change: Partial<Missing['sessions'][number]> = {}) => ({
  sectionId: SECTION,
  sectionName: 'شعبة تجريبية',
  heldOn: DAY,
  startsMinute: 960,
  endsMinute: 1050,
  withoutStatus: 0,
  ...change,
});
const past = (change: Partial<Past['sessions'][number]> = {}): Past['sessions'][number] => ({
  heldOn: DAY,
  startsMinute: 960,
  endsMinute: 1050,
  state: 'submitted',
  students: 20,
  absent: 0,
  late: 0,
  excused: 0,
  withoutStatus: 0,
  missing: false,
  ...change,
});
const HOME: Schemas['AdminHome'] = {
  now: NOW,
  enrolledStudents: 20,
  studentsWithoutSection: 0,
  parents: 15,
  teachers: 2,
  activeSections: 1,
  today: { day: '2027-01-20', closure: null, sessions: [] },
};

type Answer = Response | (() => Response | Promise<Response>);
/** By method and address; the last one given counts. */
let answers: Map<string, Answer>;
let sent: { readonly call: string; readonly body: unknown }[];
const offline = (): Response => {
  throw new TypeError('Failed to fetch');
};
const problem = (status: number, code: string) => () =>
  Response.json(
    { type: 'about:blank', title: 't', status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const json = (data: unknown) => () => Response.json(data);
const calls = (start: string) => sent.filter(({ call }) => call.startsWith(start));

beforeEach(async () => {
  // The pages load on demand: once here, so no test waits for the import.
  await Promise.all([
    import('../sections/pages.tsx'),
    import('../calendar/calendar-sheets.tsx'),
    import('../../../features/attendance/session-page.tsx'),
    import('../../../features/attendance/sheets.tsx'),
    import('../../../features/attendance/evaluation/evaluation-page.tsx'),
  ]);
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  sent = [];
  answers = new Map<string, Answer>([
    ['GET /api/admin/home', json(HOME)],
    ['GET /api/admin/missing-attendance?range=recent', json({ sessions: [], older: 0 })],
    [`GET ${API}`, json(view())],
    [
      `GET /api/admin/sections/${SECTION}/past-class-sessions`,
      json({ sectionName: 'شعبة تجريبية', sessions: [], older: null }),
    ],
  ]);
});
afterEach(() => vi.useRealTimers());

async function open(path: string) {
  window.history.replaceState(null, '', path);
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname, search } = new URL(asked.url);
    const raw = await asked.text();
    const call = `${asked.method} ${pathname}${search}`;
    sent.push({ call, body: raw === '' ? null : JSON.parse(raw) });
    const answer = answers.get(call);
    if (answer === undefined) return new Promise(() => undefined);
    return typeof answer === 'function' ? answer() : answer;
  }) as typeof fetch);
  const api = { ...fakeApi(), request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const onSignOut = vi.fn<SessionAction>(async () => null);
  render(
    <ToastProvider>
      <RouterProvider history={createBrowserHistory()}>
        <AdminLayout
          user={{
            personId: id(9),
            fullName: 'مدير تجريبي',
            gender: null,
            activeRole: 'admin',
            roles: ['admin'],
            mustChangePassword: false,
          }}
          api={api}
          onSignOut={onSignOut}
          onSwitchRole={async () => null}
          onLoaded={() => undefined}
          onChunkFailure={() => false}
          holdUpdates={() => () => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await settle();
}
const main = () => within(screen.getByRole('main'));
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
};
const button = (name: string) => main().getByRole('button', { name });
const dialog = () => screen.findByRole('dialog');
const inDialog = async (name: string) =>
  click(within(await dialog()).getByRole('button', { name }));
const rows = () =>
  main()
    .getAllByRole('listitem')
    .map(({ textContent }) => textContent);
const violations = async () =>
  (
    await axe.run(screen.queryByRole('dialog') ?? screen.getByRole('main'), {
      rules: { 'color-contrast': { enabled: false } },
    })
  ).violations;

describe('the missing attendance on the home', () => {
  const list = () => within(main().getByRole('region', { name: text.missing }));
  const recent = 'GET /api/admin/missing-attendance?range=recent';
  const older = 'GET /api/admin/missing-attendance?range=older';

  it('names each session and what it needs, and leads to it', async () => {
    answers.set(
      recent,
      json({ sessions: [missing(), missing({ startsMinute: 600, withoutStatus: 1 })], older: 0 }),
    );
    await open('/');
    await waitFor(() => expect(list().getAllByRole('link')).toHaveLength(2));
    expect(
      list()
        .getAllByRole('link')
        .map(({ textContent }) => textContent),
    ).toEqual([
      `شعبة تجريبيةالاثنين 4 كانون الثاني 2027، 16:00${text.record}`,
      `شعبة تجريبيةالاثنين 4 كانون الثاني 2027، 10:00 · ${text.withoutStatus(1)}${text.complete}`,
    ]);
    expect(list().queryByRole('button')).toBeNull();
    expect(await violations()).toEqual([]);
    await click(list().getAllByRole('link')[0] as Element);
    expect(window.location.pathname).toBe(SESSION);
  });

  it('is not mentioned when nothing is missing', async () => {
    await open('/');
    await waitFor(() => expect(screen.queryByText(text.missing)).toBeNull());
  });

  it('lists the older ones when asked', async () => {
    answers.set(recent, json({ sessions: [], older: 2 }));
    answers.set(
      older,
      json({ sessions: [missing(), missing({ heldOn: '2027-01-03' })], older: 2 }),
    );
    await open('/');
    await waitFor(() => expect(button(text.older(2))).toBeTruthy());
    expect(calls(older)).toEqual([]);
    button(text.older(2)).focus();
    await click(button(text.older(2)));
    await waitFor(() => expect(list().getAllByRole('link')).toHaveLength(2));
    // The button that asked is gone.
    expect(document.activeElement).toBe(list().getByRole('heading', { name: text.older(2) }));
    expect(await violations()).toEqual([]);
  });

  it('says so when not all of the older ones are listed', async () => {
    answers.set(
      'GET /api/admin/missing-attendance?range=recent',
      json({ sessions: [], older: 250 }),
    );
    answers.set(
      'GET /api/admin/missing-attendance?range=older',
      json({ sessions: [missing()], older: 250 }),
    );
    await open('/');
    await click(main().getByRole('button', { name: text.older(250) }));
    expect(main().getByText(text.newestOnly(1))).toBeTruthy();
  });

  it('is asked for together with the numbers', async () => {
    let arrive: (response: Response) => void = () => undefined;
    const home = new Promise<Response>((resolve) => {
      arrive = resolve;
    });
    answers.set('GET /api/admin/home', () => home);
    answers.set(
      'GET /api/admin/missing-attendance?range=recent',
      json({ sessions: [missing()], older: 0 }),
    );
    await open('/');
    expect(calls('GET /api/admin/missing-attendance')).toHaveLength(1);
    expect(main().queryByText(text.missing)).toBeNull();
    // The list was here first: it is shown, and not asked for again.
    await act(async () => arrive(Response.json(HOME)));
    await settle();
    expect(main().getByText(text.missing)).toBeTruthy();
    expect(calls('GET /api/admin/missing-attendance')).toHaveLength(1);
  });

  it('can be read again after a failure, and the home stays', async () => {
    answers.set(recent, offline);
    await open('/');
    await waitFor(() => expect(list().getByRole('alert')).toBeTruthy());
    expect(main().getByText('20')).toBeTruthy();
    answers.set(recent, json({ sessions: [missing()], older: 0 }));
    await click(list().getByRole('button', { name: strings.errors.retry }));
    await waitFor(() => expect(list().getByRole('link')).toBeTruthy());
    expect(calls('GET /api/admin/home')).toHaveLength(1);
  });
});

describe('the previous sessions', () => {
  const read = `GET /api/admin/sections/${SECTION}/past-class-sessions`;
  const shows = (sessions: Past['sessions'], older: string | null = null) =>
    answers.set(read, json({ sectionName: 'شعبة تجريبية', sessions, older }));

  it('say what was recorded, missing or not held, each with its next step', async () => {
    shows([
      past({ absent: 2, late: 1 }),
      past({ startsMinute: 900 }),
      past({ startsMinute: 840, state: 'cancelled' }),
      past({ startsMinute: 780, state: 'open', missing: true }),
      past({ startsMinute: 720, withoutStatus: 1, absent: 1 }),
      past({ startsMinute: 660, state: 'open' }),
      past({ startsMinute: 600, state: 'open', students: 0 }),
    ]);
    await open(PAST);
    expect(rows().map((row) => row?.replace(/^.*?، \d\d:\d\d/, ''))).toEqual([
      `غائب: 2 · متأخر: 1${text.open}`,
      `${text.everyone}${text.open}`,
      `${text.notHeld}${calendarStrings.undo}`,
      `${text.missing}${text.record}`,
      `${text.withoutStatus(1)}${text.complete}`,
      `${text.waiting}${text.record}`,
      text.nobody,
    ]);
    expect(rows()[0]).toContain('الاثنين 4 كانون الثاني 2027، 16:00');
    expect(main().getAllByRole('link')[0]?.getAttribute('href')).toBe(SESSION);
    expect(await violations()).toEqual([]);
    await click(main().getByRole('link', { name: adminStrings.back }));
    expect(window.location.pathname).toBe(`/sections/${SECTION}`);
  });

  it('say when there are none', async () => {
    await open(PAST);
    expect(main().getByText(text.none)).toBeTruthy();
  });

  it('go further back, one answer at a time', async () => {
    shows([past()], '2027-01-04');
    answers.set(
      `${read}?before=2027-01-04`,
      json({
        sectionName: 'شعبة تجريبية',
        sessions: [past({ heldOn: '2026-12-28' })],
        older: null,
      }),
    );
    await open(PAST);
    button(text.showOlder).focus();
    await click(button(text.showOlder));
    expect(rows()).toHaveLength(2);
    expect(main().queryByRole('button', { name: text.showOlder })).toBeNull();
    expect(document.activeElement?.textContent).toBe(text.showOlder);
    expect(calls(read)).toHaveLength(2);
    expect(await violations()).toEqual([]);
  });

  it('can be read again after a failure', async () => {
    answers.set(read, offline);
    await open(PAST);
    shows([past()]);
    await click(button(strings.errors.retry));
    expect(rows()).toHaveLength(1);
  });

  it('take back that a class was not held, and read their list again', async () => {
    shows([past({ state: 'cancelled' })]);
    answers.set('POST /api/admin/class-sessions/restore', new Response(null, { status: 204 }));
    await open(PAST);
    const undo = button(calendarStrings.undoNamed('الاثنين 4 كانون الثاني 2027، 16:00'));
    undo.focus();
    await click(undo);
    expect(await violations()).toEqual([]);
    shows([past({ state: 'open', missing: true })]);
    await inDialog(calendarStrings.undo);
    expect(calls('POST')).toEqual([
      {
        call: 'POST /api/admin/class-sessions/restore',
        body: { sectionId: SECTION, heldOn: DAY, startsMinute: 960 },
      },
    ]);
    await waitFor(() => expect(rows()[0]).toContain(text.missing));
    expect(screen.queryByRole('dialog')).toBeNull();
    // The button that asked is gone.
    await waitFor(() =>
      expect(document.activeElement).toBe(main().getByRole('heading', { level: 1 })),
    );
  });
});

describe('one session, for an admin', () => {
  const choose = (n: number, status: 'absent' | 'late') =>
    click(
      within(main().getByRole('group', { name: `طالب تجريبي ${n}` })).getByRole('button', {
        name: attendanceStrings.statuses[status],
      }),
    );

  it('takes the attendance long after the class, under the admin’s address', async () => {
    answers.set(`PUT ${API}/attendance`, json(recorded('present', 'absent')));
    await open(SESSION);
    await choose(2, 'absent');
    await click(button(attendanceStrings.send));
    await inDialog(attendanceStrings.send);
    expect(calls('PUT')).toEqual([
      {
        call: `PUT ${API}/attendance`,
        body: {
          rosterHash: 'f'.repeat(64),
          exceptions: [{ studentId: id(2), status: 'absent' }],
        },
      },
    ]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    // No limit for an admin.
    expect(main().queryByText(attendanceStrings.closed)).toBeNull();
    expect(main().getAllByRole('button')).toHaveLength(2);
    expect(main().queryByRole('button', { name: text.notHeld })).toBeNull();
    await click(main().getByRole('link', { name: text.title }));
    expect(window.location.pathname).toBe(PAST);
  });

  it('adds the status of a student who was entered late', async () => {
    answers.set(`GET ${API}`, json(recorded('present', null)));
    answers.set(`PATCH ${API}/attendance/${id(2)}`, json(recorded('present', 'excused')));
    await open(SESSION);
    expect(rows()[1]).toBe(`طالب تجريبي 2${attendanceStrings.none}${attendanceStrings.complete}`);
    const name = '\u2068طالب تجريبي 2\u2069';
    await click(button(attendanceStrings.completeNamed(name)));
    const asked = within(await dialog());
    expect(asked.getByText(attendanceStrings.enteredLate(name))).toBeTruthy();
    expect(asked.getAllByRole('radio').some((one) => (one as HTMLInputElement).checked)).toBe(
      false,
    );
    expect(await violations()).toEqual([]);
    await inDialog(attendanceStrings.save);
    expect(calls('PATCH')).toEqual([]);
    await click(asked.getByRole('radio', { name: attendanceStrings.statuses.excused }));
    await inDialog(attendanceStrings.save);
    expect(calls('PATCH').map(({ body }) => body)).toEqual([{ status: 'excused', version: null }]);
    await waitFor(() => expect(rows()[1]).toContain(attendanceStrings.statuses.excused));
  });

  it('does not send an admin to the administration when nobody was in the section', async () => {
    answers.set(`GET ${API}`, json(view({ students: [], rosterHash: null })));
    await open(SESSION);
    expect(main().getByText(attendanceStrings.nobody)).toBeTruthy();
    expect(main().queryByText(attendanceStrings.overLong)).toBeNull();
  });

  it('says that nobody held it', async () => {
    answers.set('POST /api/admin/class-sessions/cancel', new Response(null, { status: 204 }));
    await open(SESSION);
    await click(button(text.notHeld));
    expect((await dialog()).textContent).toContain(calendarStrings.notHeldTitle);
    expect(calls('POST')).toEqual([]);
    answers.set(`GET ${API}`, json(view({ state: 'cancelled', students: [], rosterHash: null })));
    await inDialog(calendarStrings.notHeldConfirm);
    expect(calls('POST').map(({ body }) => body)).toEqual([
      { sectionId: SECTION, heldOn: DAY, startsMinute: 960 },
    ]);
    await waitFor(() => expect(main().getByText(attendanceStrings.cancelledLong)).toBeTruthy());
    expect(main().queryByRole('button')).toBeNull();
  });

  it('says so when the session does not exist, with a way back', async () => {
    answers.set(`GET ${API}`, problem(404, 'not_found'));
    await open(SESSION);
    expect(main().getByRole('alert').textContent).toBe(strings.errors.notFound);
    expect(main().getByRole('link', { name: text.title })).toBeTruthy();
  });

  describe('with choices that were not sent', () => {
    const back = () =>
      act(async () => {
        const popped = new Promise((done) =>
          window.addEventListener('popstate', done, { once: true }),
        );
        window.history.back();
        await popped;
      });

    it('asks before a link, and leaves when told to', async () => {
      await open(SESSION);
      await choose(1, 'late');
      await click(screen.getAllByRole('link', { name: strings.tabs.people })[0] as Element);
      await inDialog(attendanceStrings.stay);
      expect(window.location.pathname).toBe(SESSION);
      await click(screen.getAllByRole('link', { name: strings.tabs.people })[0] as Element);
      await inDialog(attendanceStrings.leave);
      expect(window.location.pathname).toBe('/people');
    });

    it('asks on Back, which leads to the page it was opened from', async () => {
      answers.set(
        `GET /api/admin/sections/${SECTION}/past-class-sessions`,
        json({
          sectionName: 'شعبة تجريبية',
          sessions: [past({ state: 'open', missing: true })],
          older: null,
        }),
      );
      await open(PAST);
      await click(main().getByRole('link', { name: new RegExp(text.record) }));
      await waitFor(() =>
        expect(main().getByRole('group', { name: 'طالب تجريبي 1' })).toBeTruthy(),
      );
      await choose(1, 'late');
      await back();
      await inDialog(attendanceStrings.leave);
      expect(window.location.pathname).toBe(PAST);
    });
  });
});

describe('one evaluation, for an admin', () => {
  const at = `${API}/evaluations/${id(1)}`;
  const view_ = (evaluation: Schemas['StudentEvaluation']['evaluation']) => ({
    studentId: id(1),
    fullName: 'طالب تجريبي 1',
    status: 'present',
    evaluation,
    assignable: false,
    assignment: null,
  });
  const written = {
    memorization: 1,
    tajweed: 2,
    behavior: null,
    note: 'ملاحظة أولى',
    noteUnavailable: false,
    version: 4,
  };

  it('is corrected long after the class, without an assignment, and leads back to the session', async () => {
    answers.set(`GET ${API}`, json(recorded('present', 'present')));
    answers.set(`GET ${at}`, json(view_(written)));
    answers.set(`PUT ${at}`, json(view_({ ...written, version: 5 })));
    await open(SESSION);
    await click(main().getAllByRole('link', { name: /^تقييم/ })[0] as Element);
    expect(window.location.pathname).toBe(`${SESSION}/${id(1)}`);
    expect(main().getAllByRole('textbox')).toHaveLength(1);
    expect(main().queryByText(evaluationStrings.closed)).toBeNull();
    expect(main().queryByRole('button', { name: evaluationStrings.skip })).toBeNull();
    expect(await violations()).toEqual([]);
    await act(async () => {
      fireEvent.change(main().getByRole('textbox'), { target: { value: 'ملاحظة مصحّحة' } });
    });
    await click(button(evaluationStrings.saveChange));
    expect(calls('PUT')).toEqual([
      {
        call: `PUT ${at}`,
        body: { memorization: 1, tajweed: 2, behavior: null, note: 'ملاحظة مصحّحة', version: 4 },
      },
    ]);
    await waitFor(() => expect(window.location.pathname).toBe(SESSION));
  });
});
