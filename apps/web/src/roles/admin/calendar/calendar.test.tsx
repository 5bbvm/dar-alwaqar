// The closures, and a section's extra and cancelled sessions, in the admin's layout over the real API wrapper
// and a fake network (T2.1): what is asked, what shows, and what a refusal or a lost answer leads to. Synthetic
// data only.
import { addDays } from '@dar-alwaqar/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApi, type Schemas } from '../../../platform/api/client.ts';
import { formatDay, today, weekdayAndDay } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import AdminLayout from '../layout.tsx';
import type { SectionPage } from '../sections/sections-api.ts';
import { sectionStrings } from '../sections/strings.ts';
import { adminStrings } from '../strings.ts';
import type { Closure, PlannedSession } from './calendar-api.ts';
import { sessionName } from './session-words.ts';
import { calendarStrings as text } from './strings.ts';

const id = (n: number) => n.toString(16).padStart(32, '0');
const SECTION = id(1);
const ADMIN: Schemas['CurrentUser'] = {
  personId: 'a'.repeat(32),
  fullName: 'مدير تجريبي',
  gender: null,
  activeRole: 'admin',
  roles: ['admin'],
  mustChangePassword: false,
};
const section: SectionPage = {
  sectionId: SECTION,
  name: 'شعبة الفجر',
  gender: 'male',
  status: 'active',
  groupLink: null,
  version: 3,
  timetable: {
    current: [{ weekday: 1, startsMinute: 960, endsMinute: 1050 }],
    upcoming: null,
    earliestStart: '2027-01-05',
  },
  teachers: [],
  students: [],
};
const WINTER: Closure = {
  closureId: id(4),
  startsOn: '2027-01-17',
  endsOn: '2027-01-21',
  label: 'عطلة شتوية',
};
const EXTRA: PlannedSession = {
  heldOn: '2027-01-09',
  startsMinute: 600,
  endsMinute: 690,
  extra: true,
  cancelled: false,
};
const CANCELLED: PlannedSession = {
  heldOn: '2027-01-11',
  startsMinute: 960,
  endsMinute: 1050,
  extra: false,
  cancelled: true,
};

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const none = () => new Response(null, { status: 204 });
const closureSaved = () => Response.json({ saved: true, submittedOn: null });

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

/** `write` answers what is not a read; null is a lost answer. */
async function setup(
  path: string,
  {
    closures = () => [],
    planned = () => [],
    write = none,
    status = 'active',
  }: {
    closures?: () => Closure[] | Response;
    planned?: () => PlannedSession[] | Response | Promise<PlannedSession[]>;
    write?: (sent: Sent) => Response | null;
    status?: SectionPage['status'];
  } = {},
) {
  const sent: Sent[] = [];
  const listed = (key: string, value: unknown) =>
    value instanceof Response ? value : Response.json({ [key]: value });
  const real = createApi('https://app.example', () => undefined, (async (request: Request) => {
    const raw = await request.text();
    const one = {
      method: request.method,
      path: new URL(request.url).pathname.replace('/api/admin/', ''),
      body: raw === '' ? null : JSON.parse(raw),
    };
    sent.push(one);
    if (one.method === 'GET') {
      if (one.path === 'closures') return listed('closures', closures());
      if (one.path === 'sections') return listed('sections', []);
      if (one.path.endsWith('/class-sessions')) return listed('sessions', await planned());
      return Response.json({ ...section, status });
    }
    const answer = write(one);
    if (answer === null) throw new TypeError('network');
    return answer;
  }) as typeof fetch);
  const api = { ...fakeApi(), request: real.request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory(path);
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={ADMIN}
          api={api}
          onSignOut={() => new Promise(() => undefined)}
          onSwitchRole={() => new Promise(() => undefined)}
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
  const writes = () => sent.filter(({ method }) => method !== 'GET');
  const reads = (of: string) =>
    sent.filter(({ method, path: at }) => method === 'GET' && at === of).length;
  return { history, writes, reads };
}

const main = () => within(screen.getByRole('main'));
const dialog = () => within(screen.getByRole('dialog'));
const click = async (element: Element) => {
  fireEvent.click(element);
  await settle();
};
const press = (name: string) => click(main().getByRole('button', { name }));
const confirm = (name: string) => click(dialog().getByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
const focused = () => document.activeElement;
const violations = async (of: Element) =>
  (await axe.run(of, { rules: { 'color-contrast': { enabled: false } } })).violations;

// The pages load on demand: once here, so no test waits for the import.
beforeEach(async () => {
  await Promise.all([
    import('../sections/pages.tsx'),
    import('../sections/section-sheets.tsx'),
    import('./calendar-sheets.tsx'),
  ]);
});

describe('the closures', () => {
  it('are reached from the sections, and go back to them', async () => {
    const { history } = await setup('/sections');
    await click(main().getByRole('link', { name: sectionStrings.closures }));
    expect(history.path()).toBe('/sections/closures');
    expect(focused()).toBe(main().getByRole('heading', { name: text.closures }));
    expect(main().getByText(text.noClosures)).toBeTruthy();
    await click(main().getByRole('link', { name: adminStrings.back }));
    expect(history.path()).toBe('/sections');
  });

  it('show their name and days, one day only once', async () => {
    const day = { ...WINTER, closureId: id(5), endsOn: WINTER.startsOn, label: 'يوم واحد' };
    await setup('/sections/closures', { closures: () => [WINTER, day] });
    const [first, second] = main().getAllByRole('listitem');
    expect(first?.textContent).toContain('17 كانون الثاني إلى 21 كانون الثاني 2027');
    expect(second?.textContent).toBe(`يوم واحد${formatDay(WINTER.startsOn)}${text.remove}`);
    expect(await violations(screen.getByRole('main'))).toEqual([]);
  });

  it('can be read again after a failure', async () => {
    let failing = true;
    await setup('/sections/closures', {
      closures: () => (failing ? problem(500, 'internal_error') : [WINTER]),
    });
    failing = false;
    await click(main().getAllByRole('button').at(-1) as Element);
    expect(main().getByText(WINTER.label)).toBeTruthy();
  });

  it('need a name and two days in order, within the limits, before anything is sent', async () => {
    const { writes, reads } = await setup('/sections/closures', { write: closureSaved });
    await press(text.add);
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    const first = addDays(today(), 10);
    const steps: readonly (readonly [string, string, string, string])[] = [
      [text.label, '', text.label, text.labelMissing],
      [text.label, 'س'.repeat(61), text.label, text.labelTooLong],
      [
        text.label,
        '  عطلة   شتوية ',
        text.from,
        enrollmentStrings.dayOutside(
          formatDay(addDays(today(), -30)),
          formatDay(addDays(today(), 366)),
        ),
      ],
      [
        text.from,
        first,
        text.to,
        enrollmentStrings.dayOutside(formatDay(first), formatDay(addDays(first, 119))),
      ],
      [
        text.to,
        '20270-01-01',
        text.to,
        enrollmentStrings.dayOutside(formatDay(first), formatDay(addDays(first, 119))),
      ],
      [text.to, addDays(first, -1), text.to, text.endsFirst],
      [text.to, addDays(first, 120), text.to, text.tooLong],
    ];
    for (const [field, value, wrong, message] of steps) {
      fill(field, value);
      await confirm(text.add);
      expect(dialog().getByText(message), message).toBeTruthy();
      expect(focused(), message).toBe(dialog().getByLabelText(wrong));
    }
    expect(writes()).toEqual([]);
    fill(text.to, addDays(first, 119));
    await confirm(text.add);
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: 'closures',
        body: {
          closureId: expect.stringMatching(/^[0-9a-f]{32}$/),
          startsOn: first,
          endsOn: addDays(first, 119),
          label: 'عطلة شتوية',
        },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.saved)).toBeTruthy();
    expect(reads('closures')).toBe(2);
  });

  const typed = async () => {
    await press(text.add);
    fill(text.label, 'عطلة');
    fill(text.from, addDays(today(), 1));
    fill(text.to, addDays(today(), 2));
    await confirm(text.add);
  };

  it('are not put over attendance: the day is named until something is changed', async () => {
    const day = addDays(today(), 1);
    await setup('/sections/closures', {
      write: () => Response.json({ saved: false, submittedOn: day }),
    });
    await typed();
    const message = text.submitted(weekdayAndDay(day));
    expect(dialog().getByText(message)).toBeTruthy();
    fill(text.from, addDays(today(), 2));
    expect(dialog().queryByText(message)).toBeNull();
  });

  it('say why the server refused one', async () => {
    let code = 'closure_overlap';
    await setup('/sections/closures', { write: () => problem(409, code) });
    await typed();
    expect(dialog().getByText(text.closureOverlap)).toBeTruthy();
    code = 'validation_failed';
    await confirm(text.add);
    expect(dialog().getByText(text.labelInvalid)).toBeTruthy();
  });

  it('are saved once although an answer was lost, and an edit is a new one', async () => {
    let answers: (Response | null)[] = [null, problem(409, 'already_exists')];
    const { writes } = await setup('/sections/closures', { write: () => answers.shift() ?? null });
    await typed();
    await confirm(text.add);
    expect(screen.queryByRole('dialog')).toBeNull();
    const [one, two] = writes().map(({ body }) => body?.['closureId']);
    expect(two).toBe(one);
    answers = [null, closureSaved()];
    await typed();
    fill(text.to, addDays(today(), 3));
    await confirm(text.add);
    const [three, four] = writes()
      .slice(2)
      .map(({ body }) => body?.['closureId']);
    expect(four).not.toBe(three);
  });

  it('are removed after a question, also when another admin was faster', async () => {
    let list = [WINTER];
    const { writes } = await setup('/sections/closures', {
      closures: () => list,
      write: () => {
        list = [];
        return problem(404, 'not_found');
      },
    });
    await press(text.removeNamed(isolate(WINTER.label)));
    expect(dialog().getByText(text.removeTitle(isolate(WINTER.label)))).toBeTruthy();
    expect(dialog().getByText(text.removeBody)).toBeTruthy();
    await confirm(text.remove);
    expect(writes()).toEqual([
      { method: 'DELETE', path: `closures/${WINTER.closureId}`, body: null },
    ]);
    expect(main().getByText(text.noClosures)).toBeTruthy();
    expect(focused()).toBe(main().getByRole('heading', { name: text.closures }));
  });
});

describe('a section’s sessions', () => {
  const page = `/sections/${SECTION}`;

  it('show the extra and the cancelled ones, and none for an archived section', async () => {
    await setup(page, { planned: () => [EXTRA, CANCELLED, { ...EXTRA, cancelled: true }] });
    const rows = within(main().getByRole('region', { name: text.sessions })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      `السبت 9 كانون الثاني 202710:00 إلى 11:30 · ${text.extra}${text.cancel}`,
      `الاثنين 11 كانون الثاني 202716:00 إلى 17:30 · ${text.cancelled}${text.undo}`,
      `السبت 9 كانون الثاني 202710:00 إلى 11:30 · ${text.extra} · ${text.cancelled}${text.undo}`,
    ]);
    expect(await violations(screen.getByRole('main'))).toEqual([]);
  });

  it('are not shown for an archived section', async () => {
    const { reads } = await setup(page, { status: 'archived' });
    expect(main().queryByRole('region', { name: text.sessions })).toBeNull();
    expect(reads(`sections/${SECTION}/class-sessions`)).toBe(0);
  });

  it('can be read again after a failure, while the rest of the page stays', async () => {
    let failing = true;
    await setup(page, {
      planned: () => (failing ? problem(500, 'internal_error') : [EXTRA]),
    });
    expect(main().getByText(sectionStrings.times)).toBeTruthy();
    failing = false;
    const region = within(main().getByRole('region', { name: text.sessions }));
    await click(region.getAllByRole('button')[0] as Element);
    expect(region.getAllByRole('listitem')).toHaveLength(1);
  });

  it('get an extra one once its day and hours are right, and the page reads both again', async () => {
    const { writes, reads } = await setup(page);
    await press(text.extra);
    expect(
      screen.getByRole('dialog', { name: text.extraTitle(isolate(section.name)) }),
    ).toBeTruthy();
    const day = addDays(today(), 3);
    const steps: readonly (readonly [string, string, string])[] = [
      [text.date, '', text.date],
      // More than 30 days back.
      [text.date, addDays(today(), -31), text.date],
      [text.date, day, sectionStrings.from],
      [sectionStrings.from, '10:00', sectionStrings.to],
      [sectionStrings.to, '10:00', sectionStrings.to],
    ];
    for (const [field, value, wrong] of steps) {
      fill(field, value);
      await confirm(text.add);
      expect(focused(), wrong).toBe(dialog().getByLabelText(wrong));
    }
    expect(dialog().getByText(sectionStrings.endsFirst)).toBeTruthy();
    expect(writes()).toEqual([]);
    fill(sectionStrings.to, '00:00');
    await confirm(text.add);
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: 'class-sessions',
        body: {
          sessionId: expect.stringMatching(/^[0-9a-f]{32}$/),
          sectionId: SECTION,
          heldOn: day,
          startsMinute: 600,
          endsMinute: 1440,
        },
      },
    ]);
    // The version moved: a later edit of the times must start from the new one.
    expect(reads(`sections/${SECTION}`)).toBe(2);
    expect(reads(`sections/${SECTION}/class-sessions`)).toBe(2);
  });

  it('say why an extra one was refused, and take a lost answer for what it was', async () => {
    const answers = [
      problem(409, 'center_closed'),
      problem(409, 'session_overlap'),
      problem(422, 'validation_failed'),
      null,
      problem(409, 'already_exists'),
    ];
    const { writes } = await setup(page, { write: () => answers.shift() ?? null });
    await press(text.extra);
    fill(text.date, addDays(today(), 3));
    fill(sectionStrings.from, '10:00');
    fill(sectionStrings.to, '11:00');
    for (const message of [text.closed, text.sessionOverlap, enrollmentStrings.dayRefused]) {
      await confirm(text.add);
      expect(dialog().getByText(message)).toBeTruthy();
    }
    await confirm(text.add);
    await confirm(text.add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(new Set(writes().map(({ body }) => body?.['sessionId'])).size).toBe(1);
  });

  it('take an edit after a lost answer for another session', async () => {
    const answers = [null, none()];
    const { writes } = await setup(page, { write: () => answers.shift() ?? null });
    await press(text.extra);
    fill(text.date, addDays(today(), 3));
    fill(sectionStrings.from, '10:00');
    fill(sectionStrings.to, '11:00');
    await confirm(text.add);
    fill(sectionStrings.to, '11:30');
    await confirm(text.add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(new Set(writes().map(({ body }) => body?.['sessionId'])).size).toBe(2);
  });

  it.each([
    [
      'cancelled',
      EXTRA,
      'cancel',
      text.cancelNamed,
      text.cancel,
      'session_submitted',
      text.hasAttendance,
    ],
    [
      'restored',
      CANCELLED,
      'restore',
      text.undoNamed,
      text.undo,
      'session_not_restorable',
      text.notRestorable,
    ],
  ] as const)(
    'are %s after a question that names the session',
    async (_, one, path, named, button, code, refusal) => {
      let list: PlannedSession[] = [one];
      let refuse = true;
      const { writes } = await setup(page, {
        planned: () => list,
        write: () => {
          if (refuse) return problem(409, code);
          // A regular session that is not cancelled any more is an ordinary one again: not in the list.
          list = one.cancelled ? [] : [{ ...one, cancelled: true }];
          return none();
        },
      });
      // As a real press does: the sheet gives the focus back to the button.
      main()
        .getByRole('button', { name: named(sessionName(one)) })
        .focus();
      await press(named(sessionName(one)));
      expect(dialog().getByText(sessionName(one))).toBeTruthy();
      expect(await violations(screen.getByRole('dialog'))).toEqual([]);
      await confirm(button);
      expect(dialog().getByText(refusal)).toBeTruthy();
      refuse = false;
      await confirm(button);
      const { heldOn, startsMinute } = one;
      expect(writes().at(-1)).toEqual({
        method: 'POST',
        path: `class-sessions/${path}`,
        body: { sectionId: SECTION, heldOn, startsMinute },
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      const region = within(main().getByRole('region', { name: text.sessions }));
      if (one.cancelled) {
        expect(region.queryByRole('listitem')).toBeNull();
        expect(focused()).toBe(region.getByRole('heading'));
      } else {
        expect(region.getByRole('button', { name: text.undoNamed(sessionName(one)) })).toBeTruthy();
      }
    },
  );

  it('are read again after a change, also when their first reading still runs', async () => {
    let release: (list: PlannedSession[]) => void = () => undefined;
    const slow = new Promise<PlannedSession[]>((resolve) => {
      release = resolve;
    });
    let first = true;
    await setup(page, {
      planned: () => {
        if (!first) return [EXTRA];
        first = false;
        return slow;
      },
    });
    await press(text.extra);
    fill(text.date, addDays(today(), 3));
    fill(sectionStrings.from, '10:00');
    fill(sectionStrings.to, '11:30');
    await confirm(text.add);
    release([]);
    await settle();
    const region = within(main().getByRole('region', { name: text.sessions }));
    expect(region.getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('new times', () => {
  const VOIDED = [
    { heldOn: CANCELLED.heldOn, startsMinute: 960, instead: [1020, 1140] },
    { heldOn: '2027-01-18', startsMinute: 960, instead: [] },
  ];
  const CLASH = {
    teacherId: id(7),
    teacherName: 'معلم 1',
    sectionId: id(2),
    sectionName: 'شعبة النور',
    weekday: 1,
    startsMinute: 960,
    endsMinute: 1020,
  };
  const answer = (clashes: unknown[], voided: unknown[]) =>
    Response.json({ saved: clashes.length + voided.length === 0, clashes, voided });

  it('name the cancelled sessions they leave out, after the clashes, and save once accepted', async () => {
    const answers = [
      answer([CLASH], VOIDED),
      answer([], VOIDED),
      answer([], VOIDED),
      answer([], []),
    ];
    const { writes, reads } = await setup(`/sections/${SECTION}`, {
      write: () => answers.shift() ?? null,
    });
    await press(sectionStrings.editTimes);
    await confirm(sectionStrings.saveTimes);
    expect(dialog().queryByText(sectionStrings.voidedTitle)).toBeNull();
    await confirm(sectionStrings.saveAnyway);
    expect(dialog().getByText(sectionStrings.voidedTitle)).toBeTruthy();
    const day = sessionName(CANCELLED);
    expect(dialog().getByText(sectionStrings.voided(day, '17:00 و19:00'))).toBe(
      focused()?.firstElementChild,
    );
    expect(
      dialog().getByText(
        sectionStrings.voided(sessionName({ heldOn: '2027-01-18', startsMinute: 960 }), ''),
      ),
    ).toBeTruthy();
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    // Back to the form, as it was.
    await confirm(adminStrings.back);
    expect(focused()).toBe(dialog().getByRole('button', { name: sectionStrings.saveAnyway }));
    await confirm(sectionStrings.saveAnyway);
    await confirm(sectionStrings.saveTimes);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes().map(({ body }) => [body?.['acceptClashes'], body?.['acceptVoided']])).toEqual([
      [false, false],
      [true, false],
      [true, false],
      [true, true],
    ]);
    expect(reads(`sections/${SECTION}/class-sessions`)).toBe(2);
  });

  it('show a clash that came up while the question was open, before it can be accepted', async () => {
    const answers = [answer([], VOIDED), answer([CLASH], []), answer([], VOIDED), answer([], [])];
    const { writes } = await setup(`/sections/${SECTION}`, {
      write: () => answers.shift() ?? null,
    });
    await press(sectionStrings.editTimes);
    await confirm(sectionStrings.saveTimes);
    expect(dialog().getByText(sectionStrings.voidedTitle)).toBeTruthy();
    await confirm(sectionStrings.saveTimes);
    expect(dialog().queryByText(sectionStrings.voidedTitle)).toBeNull();
    expect(dialog().getByText(new RegExp(CLASH.teacherName))).toBeTruthy();
    expect(focused()).toBe(dialog().getByRole('button', { name: sectionStrings.saveAnyway }));
    await confirm(sectionStrings.saveAnyway);
    await confirm(sectionStrings.saveTimes);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes().map(({ body }) => [body?.['acceptClashes'], body?.['acceptVoided']])).toEqual([
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ]);
  });

  it('are refused over an extra session', async () => {
    await setup(`/sections/${SECTION}`, { write: () => problem(409, 'session_overlap') });
    await press(sectionStrings.editTimes);
    await confirm(sectionStrings.saveTimes);
    expect(dialog().getByText(sectionStrings.meetsExtra)).toBeTruthy();
  });

  it('say so when another admin changed the section while the question was open', async () => {
    const answers = [answer([], VOIDED), problem(409, 'stale_version')];
    const { reads } = await setup(`/sections/${SECTION}`, { write: () => answers.shift() ?? null });
    await press(sectionStrings.editTimes);
    await confirm(sectionStrings.saveTimes);
    await confirm(sectionStrings.saveTimes);
    await confirm(adminStrings.showCurrent);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads(`sections/${SECTION}`)).toBe(3);
  });
});
