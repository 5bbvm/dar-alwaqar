// The daily evaluation in the teacher's real layout, over a fake fetch (T2.4, screens 5 and 6): what is offered,
// what is sent, what each answer does to what was typed, and that nothing typed passes to another student or is lost
// without asking. Synthetic data.
import { centerTime } from '@dar-alwaqar/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluationStrings as text } from '../../features/attendance/evaluation/strings.ts';
import { attendanceStrings } from '../../features/attendance/strings.ts';
import { createApi, type Schemas } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createBrowserHistory } from '../../platform/router/router.ts';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { fakePush } from '../../testing/push.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import TeacherLayout from './layout.tsx';
import { sessionStrings } from './strings.ts';

type View = Schemas['SessionAttendance'];
type Status = View['students'][number]['status'];
type One = Schemas['StudentEvaluation'];

const SECTION = 'a'.repeat(32);
const TODAY = '2027-01-04';
const NOW = centerTime(TODAY, 980);
const CLOSES = centerTime(TODAY, 1050) + 48 * 3_600_000;
const id = (n: number): string => String(n).repeat(32);
const SESSION = `/sessions/${SECTION}/${TODAY}/960`;
const page = (n: number): string => `${SESSION}/${id(n)}`;
const API = `/api/teacher/class-sessions/${SECTION}/${TODAY}/960`;
const SAVE = (n: number): string => `PUT ${API}/evaluations/${id(n)}`;
const ASSIGN = (n: number): string => `PUT /api/teacher/students/${id(n)}/assignment`;
const TASK = { assignmentId: 'b'.repeat(32), text: 'من 1 إلى 5' };

const student = (n: number, status: Status, evaluationVersion: number | null = null) => ({
  studentId: id(n),
  fullName: `طالب تجريبي ${n}`,
  status,
  version: status === null ? null : 1,
  evaluationVersion,
});
const session = (change: Partial<View> = {}): View => ({
  sectionId: SECTION,
  sectionName: 'شعبة تجريبية',
  heldOn: TODAY,
  startsMinute: 960,
  endsMinute: 1050,
  state: 'submitted',
  opensAt: centerTime(TODAY, 960),
  closesAt: CLOSES,
  now: NOW,
  submittedAt: centerTime(TODAY, 972),
  students: [
    student(1, 'present', 1),
    student(2, 'absent'),
    student(3, 'late'),
    student(4, 'excused'),
    student(5, null),
  ],
  rosterHash: null,
  ...change,
});
const evaluation = (
  change: Partial<NonNullable<One['evaluation']>> = {},
): NonNullable<One['evaluation']> => ({
  memorization: 1,
  tajweed: null,
  behavior: null,
  note: 'ملاحظة أولى',
  noteUnavailable: false,
  version: 1,
  ...change,
});
const one = (n: number, change: Partial<One> = {}): One => ({
  studentId: id(n),
  fullName: `طالب تجريبي ${n}`,
  status: 'present',
  evaluation: null,
  assignable: true,
  assignment: null,
  ...change,
});

type Answer = () => Response | Promise<Response>;
const json =
  (data: unknown): Answer =>
  () =>
    Response.json(data);
const problem =
  (status: number, code: string): Answer =>
  () =>
    Response.json(
      { type: 'about:blank', title: 't', status, code, requestId: 'r'.repeat(32) },
      { status, headers: { 'content-type': 'application/problem+json' } },
    );
const offline: Answer = () => {
  throw new TypeError('Failed to fetch');
};
/** By method and address; the last one given counts. */
let answers: Map<string, Answer>;
let sent: { readonly call: string; readonly body: unknown }[];
const calls = (call: string) => sent.filter((one_) => one_.call === call);
const puts = () => sent.filter(({ call }) => !call.startsWith('GET'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  sent = [];
  answers = new Map<string, Answer>([
    ['GET /api/teacher/class-sessions', () => new Promise<Response>(() => undefined)],
    [`GET ${API}`, json(session())],
    [`GET ${API}/evaluations/${id(1)}`, json(one(1, { evaluation: evaluation() }))],
    [`GET ${API}/evaluations/${id(3)}`, json(one(3, { status: 'late' }))],
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function open(path: string) {
  window.history.replaceState(null, '', path);
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const call = `${asked.method} ${new URL(asked.url).pathname}`;
    sent.push({ call, body: asked.method === 'GET' ? undefined : await asked.json() });
    const answer = answers.get(call);
    if (answer === undefined) throw new Error(`No answer for ${call}`);
    return answer();
  }) as typeof fetch);
  const onSignOut = vi.fn(async () => null);
  render(
    <ToastProvider>
      <RouterProvider history={createBrowserHistory()}>
        <TeacherLayout
          user={{
            personId: id(9),
            fullName: 'معلم تجريبي',
            gender: 'male',
            activeRole: 'teacher',
            roles: ['teacher'],
            mustChangePassword: false,
          }}
          api={{ ...fakeApi(), request }}
          onSignOut={onSignOut}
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
  await settled();
}
const main = () => within(screen.getByRole('main'));
const settled = () => waitFor(() => expect(main().queryByText(strings.shell.loading)).toBeNull());
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const button = (name: string, part = main()) => part.getByRole('button', { name });
const dialog = () => screen.findByRole('dialog');
const grade = (subject: keyof typeof text.subjects, n: number) =>
  within(main().getByRole('group', { name: text.subjects[subject] })).getByRole('button', {
    name: text.grades[n - 1] as string,
  });
const box = (name: string) => main().getByRole('textbox', { name }) as HTMLTextAreaElement;
const type = (name: string, value: string) =>
  act(async () => {
    fireEvent.change(box(name), { target: { value } });
  });
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
const plain = (words: string | null | undefined) => words?.replace(/[\u2068\u2069]/g, '');
const disabled = (name: string) => button(name).getAttribute('aria-disabled') === 'true';
const violations = async () =>
  (
    await axe.run(screen.queryByRole('dialog') ?? screen.getByRole('main'), {
      rules: { 'color-contrast': { enabled: false } },
    })
  ).violations;

describe('a session whose attendance was sent', () => {
  const rows = (name: string) =>
    within(main().getByRole('region', { name }))
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent);

  it('offers the evaluation of who attended, and only the correction of who did not', async () => {
    await open(SESSION);
    expect(rows(attendanceStrings.evaluation)).toEqual([
      'طالب تجريبي 1تمتعديلتصحيح',
      'طالب تجريبي 3متأخرتقييمتصحيح',
    ]);
    expect(main().getByText('1 من 2')).toBeTruthy();
    expect(rows(attendanceStrings.notHere)).toEqual([
      'طالب تجريبي 2غائبتصحيح',
      'طالب تجريبي 4معذورتصحيح',
    ]);
    expect(rows(attendanceStrings.none)).toEqual(['طالب تجريبي 5بلا حالةإكمال']);
    expect(await violations()).toEqual([]);
    await click(
      main().getByRole('link', {
        name: attendanceStrings.evaluateNamed('\u2068طالب تجريبي 3\u2069'),
      }),
    );
    expect(window.location.pathname).toBe(page(3));
    await waitFor(() => expect(heading()).toBe('طالب تجريبي 3'));
  });

  it('only shows what was written once the time is over', async () => {
    answers.set(`GET ${API}`, json(session({ now: CLOSES })));
    await open(SESSION);
    expect(rows(attendanceStrings.evaluation)).toEqual([
      'طالب تجريبي 1حاضرتمعرض',
      'طالب تجريبي 3متأخر',
    ]);
    await click(main().getByRole('link', { name: /^عرض/ }));
    await waitFor(() => expect(main().getByText('ملاحظة أولى')).toBeTruthy());
    expect(main().getByText(text.closed)).toBeTruthy();
    expect(main().getByText('ممتاز')).toBeTruthy();
    expect(main().queryByRole('textbox')).toBeNull();
    expect(main().queryByRole('button')).toBeNull();
    expect(await violations()).toEqual([]);
  });

  describe('when someone who was evaluated is marked absent', () => {
    const patch = `PATCH ${API}/attendance/${id(1)}`;
    const ask = async (status: 'absent' | 'late') => {
      await click(button(attendanceStrings.correctNamed('\u2068طالب تجريبي 1\u2069')));
      const sheet = within(await dialog());
      await click(sheet.getByRole('radio', { name: attendanceStrings.statuses[status] }));
      return sheet;
    };

    it('says that the evaluation goes, and agrees only to the one that was seen', async () => {
      answers.set(patch, json(session({ students: [student(1, 'absent')] })));
      await open(SESSION);
      const sheet = await ask('absent');
      expect(sheet.getByText(attendanceStrings.evaluationGoes)).toBeTruthy();
      expect(await violations()).toEqual([]);
      await click(button(attendanceStrings.saveAndDelete, sheet));
      expect(puts()).toEqual([
        { call: patch, body: { status: 'absent', version: 1, removesEvaluation: 1 } },
      ]);
      await waitFor(() => expect(rows(attendanceStrings.notHere)).toHaveLength(1));
    });

    it('says and agrees to nothing for a status that keeps it', async () => {
      answers.set(patch, json(session()));
      await open(SESSION);
      const sheet = await ask('late');
      expect(sheet.queryByText(attendanceStrings.evaluationGoes)).toBeNull();
      await click(button(attendanceStrings.saveCorrection, sheet));
      expect(puts()).toEqual([{ call: patch, body: { status: 'late', version: 1 } }]);
    });

    it('never agrees by itself to a newer one: it reads again, and the question is asked anew', async () => {
      answers.set(patch, problem(409, 'evaluation_exists'));
      await open(SESSION);
      const sheet = await ask('absent');
      answers.set(`GET ${API}`, json(session({ students: [student(1, 'present', 2)] })));
      await click(button(attendanceStrings.saveAndDelete, sheet));
      await waitFor(() =>
        expect(main().getByRole('alert').textContent).toBe(attendanceStrings.evaluatedMeanwhile),
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(puts()).toHaveLength(1);
      await click(button(attendanceStrings.saveAndDelete, await ask('absent')));
      expect(puts()[1]?.body).toEqual({ status: 'absent', version: 1, removesEvaluation: 2 });
    });
  });
});

describe('evaluating one student', () => {
  it('saves the grades, the note and the assignment, and goes on to the next who attended', async () => {
    answers.set(SAVE(1), json(one(1, { evaluation: evaluation({ version: 2 }) })));
    answers.set(ASSIGN(1), json(TASK));
    await open(page(1));
    expect(heading()).toBe('طالب تجريبي 1');
    expect(main().getByText(text.place(1, 2))).toBeTruthy();
    expect(grade('memorization', 1).getAttribute('aria-pressed')).toBe('true');
    expect(box(text.note).value).toBe('ملاحظة أولى');
    // Nothing was changed, so there is nothing to save.
    expect(disabled(text.saveNext)).toBe(true);
    expect(await violations()).toEqual([]);
    await click(grade('tajweed', 2));
    await click(grade('memorization', 1));
    await type(text.note, '  ملاحظة ثانية \u200f');
    await type(text.assignment, TASK.text);
    await click(button(text.saveNext));
    expect(puts()).toEqual([
      {
        call: SAVE(1),
        body: { memorization: null, tajweed: 2, behavior: null, note: 'ملاحظة ثانية', version: 1 },
      },
      {
        call: ASSIGN(1),
        body: {
          assignmentId: expect.stringMatching(/^[0-9a-f]{32}$/),
          text: TASK.text,
          replaces: null,
        },
      },
    ]);
    await waitFor(() => expect(heading()).toBe('طالب تجريبي 3'));
    expect(window.location.pathname).toBe(page(3));
    expect(screen.getByText(text.saved)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Another child's page starts empty, and the session was read once.
    expect([box(text.note).value, box(text.assignment).value]).toEqual(['', '']);
    expect(main().queryByRole('button', { pressed: true })).toBeNull();
    expect(calls(`GET ${API}`)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('طالب تجريبي 3'));
  });

  it('sends only the part that changed, and returns to the session after the last student', async () => {
    answers.set(
      `GET ${API}/evaluations/${id(3)}`,
      json(one(3, { evaluation: evaluation(), assignment: TASK })),
    );
    answers.set(ASSIGN(3), json({ assignmentId: 'c'.repeat(32), text: 'من 6 إلى 9' }));
    await open(page(3));
    expect(main().queryByRole('button', { name: text.skip })).toBeNull();
    await type(text.assignment, 'من 6 إلى 9');
    await click(button(text.save));
    expect(puts()).toHaveLength(1);
    expect(puts()[0]).toMatchObject({ call: ASSIGN(3), body: { replaces: TASK.assignmentId } });
    await waitFor(() => expect(window.location.pathname).toBe(SESSION));
  });

  it('counts what is left as the server does, and refuses a longer text', async () => {
    await open(page(3));
    expect(main().getByText(new RegExp(text.remaining(300)))).toBeTruthy();
    await type(text.note, `${'ن'.repeat(298)}\u200f  `);
    expect(main().getByText(new RegExp(text.remaining(2)))).toBeTruthy();
    await type(text.note, 'ن'.repeat(303));
    expect(main().getByText(text.tooLong(3))).toBeTruthy();
    expect(box(text.note).getAttribute('aria-invalid')).toBe('true');
    expect(disabled(text.save)).toBe(true);
    expect(await violations()).toEqual([]);
    await type(text.note, '');
    await type(text.assignment, 'ن'.repeat(201));
    expect(main().getByText(text.tooLong(1))).toBeTruthy();
    expect(disabled(text.save)).toBe(true);
  });

  it('does not empty a saved evaluation or an assignment, and says so', async () => {
    answers.set(
      `GET ${API}/evaluations/${id(1)}`,
      json(one(1, { evaluation: evaluation(), assignment: TASK })),
    );
    await open(page(1));
    await type(text.assignment, ' ');
    expect(main().getByText(text.assignmentStays)).toBeTruthy();
    expect(disabled(text.saveNext)).toBe(true);
    await click(grade('memorization', 1));
    await type(text.note, '');
    expect(main().getByText(text.empty).getAttribute('role')).toBe('status');
    expect(disabled(text.saveNext)).toBe(true);
    await click(button(text.saveNext));
    expect(puts()).toEqual([]);
  });

  it('keeps everything when the connection fails, and sends the same again', async () => {
    answers.set(SAVE(3), offline);
    answers.set(ASSIGN(3), offline);
    await open(page(3));
    await click(grade('behavior', 4));
    await type(text.assignment, TASK.text);
    await click(button(text.save));
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.offline));
    expect(box(text.assignment).value).toBe(TASK.text);
    await click(button(strings.errors.retry));
    await waitFor(() => expect(puts()).toHaveLength(4));
    expect(puts().slice(2)).toEqual(puts().slice(0, 2));
    // A changed text is another assignment.
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    await type(text.assignment, 'نص آخر');
    await click(button(text.save));
    await waitFor(() => expect(puts()).toHaveLength(6));
    const name = (index: number) =>
      (puts()[index]?.body as { assignmentId: string } | undefined)?.assignmentId;
    expect(name(5)).toMatch(/^[0-9a-f]{32}$/);
    expect(name(5)).not.toBe(name(1));
  });

  it('keeps only what was not saved when one of the two fails', async () => {
    answers.set(SAVE(3), json(one(3, { evaluation: evaluation({ memorization: 2, note: null }) })));
    answers.set(ASSIGN(3), offline);
    await open(page(3));
    await click(grade('memorization', 2));
    await type(text.assignment, TASK.text);
    await click(button(text.save));
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.offline));
    answers.set(ASSIGN(3), json(TASK));
    await click(button(strings.errors.retry));
    await waitFor(() => expect(window.location.pathname).toBe(SESSION));
    expect(calls(SAVE(3))).toHaveLength(1);
    expect(calls(ASSIGN(3))).toHaveLength(2);
  });

  it('never sends an assignment that nobody changed', async () => {
    answers.set(
      `GET ${API}/evaluations/${id(3)}`,
      json(one(3, { evaluation: evaluation(), assignment: TASK })),
    );
    answers.set(SAVE(3), json(one(3, { evaluation: evaluation({ version: 2 }) })));
    await open(page(3));
    await click(grade('tajweed', 1));
    await click(button(text.save));
    await waitFor(() => expect(window.location.pathname).toBe(SESSION));
    expect(puts().map(({ call }) => call)).toEqual([SAVE(3)]);
  });

  it('does not bring back an assignment that was saved and then replaced by a colleague', async () => {
    answers.set(SAVE(3), problem(409, 'stale_version'));
    answers.set(ASSIGN(3), json({ assignmentId: 'c'.repeat(32), text: 'واجبي' }));
    await open(page(3));
    await click(grade('tajweed', 1));
    await type(text.assignment, 'واجبي');
    answers.set(
      `GET ${API}/evaluations/${id(3)}`,
      json(one(3, { evaluation: evaluation(), assignment: TASK })),
    );
    await click(button(text.save));
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.changed));
    expect(box(text.assignment).value).toBe(TASK.text);
    await click(button(text.save));
    expect(calls(ASSIGN(3))).toHaveLength(1);
  });

  it('keeps what was typed beside a colleague’s change, names it, and overwrites only knowingly', async () => {
    answers.set(SAVE(1), problem(409, 'stale_version'));
    await open(page(1));
    await type(text.note, 'ملاحظتي');
    answers.set(
      `GET ${API}/evaluations/${id(1)}`,
      json(one(1, { evaluation: evaluation({ note: 'ملاحظة زميل', behavior: 3, version: 2 }) })),
    );
    await click(button(text.saveNext));
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.changed));
    expect(box(text.note).value).toBe('ملاحظتي');
    expect(plain(main().getByText(/^المحفوظ الآن/).textContent)).toBe(text.savedNow('ملاحظة زميل'));
    // What was not touched here shows the newer value.
    expect(grade('behavior', 3).getAttribute('aria-pressed')).toBe('true');
    expect(await violations()).toEqual([]);
    answers.set(SAVE(1), json(one(1, { evaluation: evaluation({ version: 3 }) })));
    await click(button(text.saveNext));
    expect(puts().at(-1)?.body).toEqual({
      memorization: 1,
      tajweed: null,
      behavior: 3,
      note: 'ملاحظتي',
      version: 2,
    });
    await waitFor(() => expect(window.location.pathname).toBe(page(3)));
  });

  it('replaces a colleague’s newer assignment only after showing it', async () => {
    answers.set(ASSIGN(3), problem(409, 'stale_version'));
    await open(page(3));
    await type(text.assignment, 'واجبي');
    answers.set(`GET ${API}/evaluations/${id(3)}`, json(one(3, { assignment: TASK })));
    await click(button(text.save));
    await waitFor(() => expect(main().getByText(/^المحفوظ الآن/)).toBeTruthy());
    answers.set(ASSIGN(3), json({ assignmentId: 'c'.repeat(32), text: 'واجبي' }));
    await click(button(text.save));
    expect(puts().at(-1)?.body).toMatchObject({ text: 'واجبي', replaces: TASK.assignmentId });
    // The server took the first ID, or may have: it would refuse it for ever.
    const [first, second] = calls(ASSIGN(3)).map(({ body }) => body as { assignmentId: string });
    expect(second?.assignmentId).not.toBe(first?.assignmentId);
  });

  it('gives the same words a new ID once an answer came after a lost one', async () => {
    answers.set(ASSIGN(3), offline);
    await open(page(3));
    await type(text.assignment, 'واجبي');
    await click(button(text.save));
    await waitFor(() => expect(main().getByText(text.offline)).toBeTruthy());
    // It had arrived, and a colleague replaced it.
    answers.set(ASSIGN(3), problem(409, 'stale_version'));
    answers.set(`GET ${API}/evaluations/${id(3)}`, json(one(3, { assignment: TASK })));
    await click(button(strings.errors.retry));
    await waitFor(() => expect(main().getByText(text.changed)).toBeTruthy());
    answers.set(ASSIGN(3), json({ assignmentId: 'c'.repeat(32), text: 'واجبي' }));
    await click(button(text.save));
    const ids = calls(ASSIGN(3)).map(({ body }) => (body as { assignmentId: string }).assignmentId);
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it.each([
    ['marked absent', 'stale_version', { status: 'absent' as const }, NOW, text.notAttended],
    ['too late', 'session_not_open', {}, CLOSES, text.closed],
  ])(
    'says why when it became %s meanwhile, and leaves without a question',
    async (_why, code, change, now, words) => {
      answers.set(SAVE(3), problem(409, code));
      await open(page(3));
      await click(grade('tajweed', 1));
      answers.set(`GET ${API}/evaluations/${id(3)}`, json(one(3, change)));
      answers.set(`GET ${API}`, json(session({ now })));
      await click(button(text.save));
      await waitFor(() => expect(main().getByText(words)).toBeTruthy());
      expect(main().queryByRole('alert')).toBeNull();
      expect(main().queryByRole('textbox')).toBeNull();
      await click(main().getByRole('link', { name: sessionStrings.backToSession }));
      expect(window.location.pathname).toBe(SESSION);
    },
  );

  it('shows an unexpected refusal with its reference, and keeps what was typed', async () => {
    answers.set(SAVE(3), problem(503, 'service_unavailable'));
    await open(page(3));
    await type(text.note, 'ملاحظة');
    await click(button(text.save));
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    expect(box(text.note).value).toBe('ملاحظة');
    expect(disabled(text.save)).toBe(false);
  });

  it('changes nothing beside a note that cannot be shown; the assignment can still be replaced', async () => {
    answers.set(
      `GET ${API}/evaluations/${id(3)}`,
      json(
        one(3, {
          evaluation: evaluation({ note: null, noteUnavailable: true }),
          assignment: { ...TASK, text: null },
        }),
      ),
    );
    await open(page(3));
    expect(main().getByText(text.noteUnavailable)).toBeTruthy();
    expect(main().getByText('ممتاز')).toBeTruthy();
    expect(main().queryByRole('group')).toBeNull();
    expect(main().getByText(text.assignmentUnavailable)).toBeTruthy();
    answers.set(ASSIGN(3), json(TASK));
    await type(text.assignment, TASK.text);
    await click(button(text.save));
    expect(puts()).toHaveLength(1);
    expect(puts()[0]?.body).toMatchObject({ replaces: TASK.assignmentId });
  });

  it('shows an assignment once, in its field, beside a note that cannot be shown', async () => {
    answers.set(
      `GET ${API}/evaluations/${id(3)}`,
      json(
        one(3, {
          evaluation: evaluation({ note: null, noteUnavailable: true }),
          assignment: TASK,
        }),
      ),
    );
    await open(page(3));
    expect(box(text.assignment).value).toBe(TASK.text);
    expect(main().getAllByText(text.assignment)).toHaveLength(1);
  });

  it('has no assignment for a student who is in another section now', async () => {
    answers.set(`GET ${API}/evaluations/${id(3)}`, json(one(3, { assignable: false })));
    await open(page(3));
    expect(main().queryByRole('textbox', { name: text.assignment })).toBeNull();
    expect(box(text.note)).toBeTruthy();
  });

  it('can be read again after a failure', async () => {
    answers.set(`GET ${API}/evaluations/${id(3)}`, offline);
    await open(page(3));
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    answers.set(`GET ${API}/evaluations/${id(3)}`, json(one(3)));
    await click(button(strings.errors.retry));
    await waitFor(() => expect(heading()).toBe('طالب تجريبي 3'));
    expect(calls(`GET ${API}`)).toHaveLength(1);
  });

  it('asks before something that was not saved is left, also for the next student', async () => {
    await open(page(1));
    // Untouched, it is left at once.
    await click(button(text.skip));
    await waitFor(() => expect(heading()).toBe('طالب تجريبي 3'));
    await click(grade('memorization', 1));
    await click(main().getByRole('link', { name: sessionStrings.backToSession }));
    const sheet = within(await dialog());
    expect(sheet.getByText(text.leaveBody)).toBeTruthy();
    await click(button(attendanceStrings.stay, sheet));
    expect(grade('memorization', 1).getAttribute('aria-pressed')).toBe('true');
    expect(window.location.pathname).toBe(page(3));
    await click(main().getByRole('link', { name: sessionStrings.backToSession }));
    await click(button(text.leave, within(await dialog())));
    await waitFor(() => expect(window.location.pathname).toBe(SESSION));
    expect(puts()).toEqual([]);
  });

  it('takes no change while it is on its way', async () => {
    const waiting = Promise.withResolvers<Response>();
    answers.set(SAVE(1), () => waiting.promise);
    await open(page(1));
    await click(grade('tajweed', 2));
    await click(button(text.saveNext));
    await click(grade('tajweed', 3));
    await type(text.note, 'أخرى');
    await click(button(text.skip));
    expect(window.location.pathname).toBe(page(1));
    expect(grade('tajweed', 2).getAttribute('aria-pressed')).toBe('true');
    expect(box(text.note).value).toBe('ملاحظة أولى');
    await act(async () => waiting.resolve(Response.json(one(1, { evaluation: evaluation() }))));
    await waitFor(() => expect(window.location.pathname).toBe(page(3)));
  });
});
