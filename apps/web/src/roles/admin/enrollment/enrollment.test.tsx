// A student's section in the admin's layout, over the real API wrapper and a fake network (T1.4): what is
// asked, what shows, and what a refusal or a lost answer leads to. Synthetic data only.
import { addDays } from '@dar-alwaqar/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../../../platform/api/client.ts';
import { formatDay, formatFirstDay, today } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import AdminLayout from '../layout.tsx';
import type { PersonPage } from '../people/people-api.ts';
import { peopleStrings } from '../people/strings.ts';
import type { SectionPage } from '../sections/sections-api.ts';
import { sectionStrings } from '../sections/strings.ts';
import { adminStrings } from '../strings.ts';
import type { Stay } from './enrollment-api.ts';
import { enrollmentStrings as text } from './strings.ts';

beforeAll(async () => {
  await Promise.all([
    import('../people/pages.tsx'),
    import('../people/add.tsx'),
    import('../sections/pages.tsx'),
    import('../sections/section-sheets.tsx'),
    import('./enrollment-sheet.tsx'),
  ]);
});

const id = (n: number) => n.toString(16).padStart(32, '0');
const STUDENT = id(1);
const NAME = 'أحمد';
const [FAJR, NOOR, OLD] = [id(11), id(12), id(13)];
const NAMES = new Map([
  [FAJR, 'شعبة الفجر'],
  [NOOR, 'شعبة النور'],
  [OLD, 'شعبة قديمة'],
]);
const day = (offset: number) => addDays(today(), offset);
const stay = (n: number, sectionId: string, startsOn: string, endsOn: string | null): Stay => ({
  enrollmentId: id(n),
  sectionId,
  sectionName: NAMES.get(sectionId) ?? '',
  startsOn,
  endsOn,
});
const student = (enrollments: Stay[] = []): PersonPage => ({
  personId: STUDENT,
  fullName: NAME,
  gender: 'male',
  version: 1,
  student: true,
  guardians: [],
  children: [],
  enrollments,
  account: null,
});
const timetable = { current: [], upcoming: null, earliestStart: day(0) };
const sections = [FAJR, NOOR, OLD].map((sectionId) => ({
  sectionId,
  name: NAMES.get(sectionId),
  gender: 'male',
  status: sectionId === OLD ? 'archived' : 'active',
  timetable,
  teachers: 1,
  students: 0,
}));

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const none = () => new Response(null, { status: 204 });

interface Sent {
  readonly path: string;
  readonly body: Record<string, unknown>;
}
interface Server {
  /** The student's file, or a section's page, as it is now. */
  readonly page?: () => PersonPage | SectionPage;
  /** Answers a change; null is a lost answer. */
  readonly write?: (sent: Sent) => Response | null;
  readonly parents?: readonly unknown[];
  readonly sectionsFail?: () => boolean;
  readonly gone?: () => boolean;
  /** No section is active any more. */
  readonly noneLeft?: () => boolean;
}

async function setup(
  path: string,
  {
    page = student,
    write = none,
    parents = [],
    sectionsFail = () => false,
    gone = () => false,
    noneLeft = () => false,
  }: Server = {},
) {
  const writes: Sent[] = [];
  const searches: Record<string, unknown>[] = [];
  const real = createApi('https://app.example', () => undefined, (async (request: Request) => {
    const raw = await request.text();
    const at = new URL(request.url).pathname.replace('/api/admin/', '');
    const body = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>);
    if (at === 'people/search') {
      searches.push(body);
      const people = body['list'] === 'parents' ? parents : LISTED;
      return Response.json({ total: people.length, awaitingFirstSignIn: 0, people });
    }
    if (at === 'people/same-name') return Response.json({ people: [] });
    if (at === 'sections') {
      if (sectionsFail()) return problem(500, 'internal_error');
      return Response.json({
        sections: noneLeft()
          ? []
          : sections.filter(({ sectionId }) => sectionId !== FAJR || !gone()),
      });
    }
    if (at.endsWith('/class-sessions')) return Response.json({ sessions: [] });
    if (request.method === 'GET') return Response.json(page());
    writes.push({ path: at, body });
    const answer = write({ path: at, body });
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
          user={{
            personId: 'a'.repeat(32),
            fullName: 'مدير تجريبي',
            gender: null,
            activeRole: 'admin',
            roles: ['admin'],
            mustChangePassword: false,
          }}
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
  return { writes, searches, history };
}
const LISTED = [
  { personId: STUDENT, fullName: NAME, children: [], section: 'شعبة الفجر', account: null },
  { personId: id(2), fullName: 'حمزة', children: [], section: null, account: null },
];

const main = () => within(screen.getByRole('main'));
const dialog = () => within(screen.getByRole('dialog'));
const click = async (element: Element) => {
  (element as HTMLElement).focus();
  fireEvent.click(element);
  await settle();
};
const press = (name: string) => click(main().getByRole('button', { name }));
const confirm = (name: string) => click(dialog().getByRole('button', { name }));
type Scope = ReturnType<typeof main>;
const field = (scope: Scope, label: string) => scope.getByLabelText<HTMLInputElement>(label);
const fill = (scope: Scope, label: string, value: string) =>
  fireEvent.change(field(scope, label), { target: { value } });
const options = (scope: Scope, label: string) =>
  [...scope.getByLabelText<HTMLSelectElement>(label).options].map((option) => option.text);
const violations = async (of: Element) =>
  (await axe.run(of, { rules: { 'color-contrast': { enabled: false } } })).violations;
const PAGE = `/people/${STUDENT}`;
const at = (rest: string) => `students/${STUDENT}/enrollments${rest}`;

describe('a student’s page', () => {
  it('shows the section since its first day, and the ones before with their days', async () => {
    const stays = [
      stay(3, FAJR, day(-5), null),
      stay(2, NOOR, '2026-02-01', '2026-09-06'),
      stay(1, OLD, '2025-12-31', '2026-02-01'),
      stay(4, OLD, '2025-12-01', '2025-12-02'),
    ];
    await setup(PAGE, { page: () => student(stays) });
    expect(main().getByText(text.since(formatDay(day(-5))))).toBeTruthy();
    expect(main().getByText('1 شباط إلى 5 أيلول 2026')).toBeTruthy();
    // Over the new year each day says its own, and a single day is written once.
    expect(main().getByText('31 كانون الأول 2025 إلى 31 كانون الثاني 2026')).toBeTruthy();
    expect(main().getByText('1 كانون الأول 2025')).toBeTruthy();
    expect(main().getAllByRole('button', { name: text.transfer })).toHaveLength(1);
    expect(main().queryByRole('button', { name: text.enroll })).toBeNull();
    expect(await violations(screen.getByRole('main'))).toEqual([]);
  });

  it('shows today’s section and tomorrow’s after a transfer, and changes only the open one', async () => {
    const stays = [stay(2, NOOR, day(1), null), stay(1, FAJR, day(-5), day(1))];
    const { writes } = await setup(PAGE, { page: () => student(stays) });
    expect(main().getByText(text.lastDay(formatDay(day(0))))).toBeTruthy();
    expect(main().getByText(text.startsOn(formatDay(day(1))))).toBeTruthy();
    // Called off: the last day is today, so the stay that starts tomorrow covers no day.
    await press(text.end);
    await confirm(text.endConfirm);
    expect(writes).toEqual([{ path: at(`/${id(2)}/end`), body: { endsOn: day(1) } }]);
  });

  it('shows one section after a transfer that was called off by another one back', async () => {
    const stays = [stay(2, FAJR, day(1), null), stay(1, FAJR, day(-5), day(1))];
    const { writes } = await setup(PAGE, { page: () => student(stays) });
    expect(main().getAllByText('شعبة الفجر')).toHaveLength(1);
    expect(main().getByText(text.since(formatDay(day(-5))))).toBeTruthy();
    await press(text.end);
    await confirm(text.endConfirm);
    expect(writes).toEqual([{ path: at(`/${id(2)}/end`), body: { endsOn: day(1) } }]);
  });

  it('says when a student whose last day is today can join a section again', async () => {
    await setup(PAGE, { page: () => student([stay(1, FAJR, day(-5), day(1))]) });
    expect(main().getByText(text.againTomorrow)).toBeTruthy();
    for (const name of [text.enroll, text.transfer, text.end]) {
      expect(main().queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('enrolling', () => {
  it('asks for the section and the day, and offers the active sections only', async () => {
    let stays: Stay[] = [];
    const { writes } = await setup(PAGE, {
      page: () => student(stays),
      write: () => {
        stays = [stay(1, FAJR, day(-30), null)];
        return none();
      },
    });
    expect(main().getByText(text.none)).toBeTruthy();
    await press(text.enroll);
    expect(screen.getByRole('dialog', { name: text.enrollTitle(isolate(NAME)) })).toBeTruthy();
    expect(options(dialog(), text.section)).toEqual([text.choose, 'شعبة الفجر', 'شعبة النور']);
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    expect(field(dialog(), text.from).value).toBe(day(0));
    await confirm(text.enrollConfirm);
    expect(dialog().getByText(text.sectionMissing)).toBeTruthy();
    expect(document.activeElement).toBe(field(dialog(), text.section));
    fill(dialog(), text.section, FAJR);
    const range = text.dayOutside(formatDay(day(-30)), formatDay(day(0)));
    for (const wrong of [day(-31), day(1), '']) {
      fill(dialog(), text.from, wrong);
      await confirm(text.enrollConfirm);
      expect(dialog().getByText(range), wrong).toBeTruthy();
      expect(document.activeElement).toBe(field(dialog(), text.from));
    }
    expect(writes).toEqual([]);
    fill(dialog(), text.from, day(-30));
    await confirm(text.enrollConfirm);
    expect(writes).toEqual([
      {
        path: at(''),
        body: {
          enrollmentId: expect.stringMatching(/^[0-9a-f]{32}$/),
          sectionId: FAJR,
          startsOn: day(-30),
        },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.saved)).toBeTruthy();
    expect(main().getByText('شعبة الفجر')).toBeTruthy();
  });

  it('never offers a day of an earlier section', async () => {
    await setup(PAGE, { page: () => student([stay(1, FAJR, day(-20), day(-3))]) });
    await press(text.enroll);
    fill(dialog(), text.section, FAJR);
    fill(dialog(), text.from, day(-4));
    await confirm(text.enrollConfirm);
    expect(dialog().getByText(text.dayOutside(formatDay(day(-3)), formatDay(day(0))))).toBeTruthy();
  });

  it.each([
    ['enrollment_overlap', text.overlap],
    ['section_unavailable', text.sectionUnavailable],
    ['validation_failed', text.dayRefused],
  ])('says why after %s, and reads the page again when it closes', async (code, message) => {
    let stays: Stay[] = [];
    await setup(PAGE, {
      page: () => student(stays),
      write: () => {
        stays = [stay(9, NOOR, day(0), null)];
        return problem(code === 'validation_failed' ? 422 : 409, code);
      },
    });
    await press(text.enroll);
    fill(dialog(), text.section, FAJR);
    await confirm(text.enrollConfirm);
    expect(dialog().getByRole('alert').textContent).toBe(message);
    await confirm(strings.shell.cancel);
    expect(main().getByText('شعبة النور')).toBeTruthy();
  });

  it('takes a repeat after a lost answer as saved, when it is what was asked', async () => {
    let stays: Stay[] = [];
    let lost = true;
    const { writes } = await setup(PAGE, {
      page: () => student(stays),
      write: ({ body }) => {
        if (!lost) return problem(409, 'already_exists');
        lost = false;
        stays = [{ ...stay(0, FAJR, day(0), null), enrollmentId: String(body['enrollmentId']) }];
        return null;
      },
    });
    await press(text.enroll);
    fill(dialog(), text.section, FAJR);
    await confirm(text.enrollConfirm);
    expect(dialog().getByRole('alert')).toBeTruthy();
    await confirm(text.enrollConfirm);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes[1]).toEqual(writes[0]);
  });

  it.each([
    ['another section', text.section, NOOR],
    ['another day', text.from, day(-1)],
  ])('never takes a repeat with %s as saved', async (_label, label, value) => {
    let stays: Stay[] = [];
    let lost = true;
    await setup(PAGE, {
      page: () => student(stays),
      write: ({ body }) => {
        if (!lost) return problem(409, 'already_exists');
        lost = false;
        stays = [{ ...stay(0, FAJR, day(0), null), enrollmentId: String(body['enrollmentId']) }];
        return null;
      },
    });
    await press(text.enroll);
    fill(dialog(), text.section, FAJR);
    await confirm(text.enrollConfirm);
    fill(dialog(), label, value);
    await confirm(text.enrollConfirm);
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
    await confirm(adminStrings.showCurrent);
    expect(main().getByText('شعبة الفجر')).toBeTruthy();
  });

  it('offers to read the sections again when that failed', async () => {
    let fails = true;
    await setup(PAGE, { sectionsFail: () => fails });
    await press(text.enroll);
    expect(dialog().getByRole('alert')).toBeTruthy();
    fails = false;
    await confirm(strings.errors.retry);
    expect(options(dialog(), text.section)).toHaveLength(3);
  });
});

describe('transferring', () => {
  it('starts tomorrow unless told otherwise, in another section', async () => {
    const { writes } = await setup(PAGE, { page: () => student([stay(1, FAJR, day(-2), null)]) });
    await press(text.transfer);
    expect(screen.getByRole('dialog', { name: text.transferTitle(isolate(NAME)) })).toBeTruthy();
    expect(dialog().getByText(text.fromSection(isolate('شعبة الفجر')))).toBeTruthy();
    expect(options(dialog(), text.to)).toEqual([text.choose, 'شعبة النور']);
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    expect(field(dialog(), text.startingOn).value).toBe(day(1));
    fill(dialog(), text.to, NOOR);
    for (const wrong of [day(-3), day(2)]) {
      fill(dialog(), text.startingOn, wrong);
      await confirm(text.transfer);
      expect(
        dialog().getByText(text.dayOutside(formatDay(day(-2)), formatDay(day(1)))),
      ).toBeTruthy();
    }
    fill(dialog(), text.startingOn, day(1));
    await confirm(text.transfer);
    expect(writes).toEqual([
      {
        path: at(`/${id(1)}/transfer`),
        body: { enrollmentId: expect.any(String), sectionId: NOOR, startsOn: day(1) },
      },
    ]);
  });

  it('says that another admin changed the student first', async () => {
    let stays = [stay(1, FAJR, day(-2), null)];
    await setup(PAGE, {
      page: () => student(stays),
      write: () => {
        stays = [stay(1, FAJR, day(-2), day(0))];
        return problem(409, 'stale_version');
      },
    });
    await press(text.transfer);
    fill(dialog(), text.to, NOOR);
    await confirm(text.transfer);
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
    await confirm(adminStrings.showCurrent);
    expect(main().getByRole('button', { name: text.enroll })).toBeTruthy();
  });
});

describe('ending', () => {
  const open = (startsOn: string) => [stay(1, FAJR, startsOn, null)];

  it('sends the day after the last one, and says what stays', async () => {
    const { writes } = await setup(PAGE, { page: () => student(open(day(-2))) });
    await press(text.end);
    const title = text.endTitle(isolate(NAME), isolate('شعبة الفجر'));
    expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
    expect(dialog().getByText(text.endBody)).toBeTruthy();
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    // The day before the first one closes a mistake; no earlier one, and none to come.
    const range = text.dayOutside(formatDay(day(-3)), formatDay(day(0)));
    for (const wrong of [day(-4), day(1)]) {
      fill(dialog(), text.last, wrong);
      await confirm(text.endConfirm);
      expect(dialog().getByText(range)).toBeTruthy();
    }
    fill(dialog(), text.last, day(0));
    await confirm(text.endConfirm);
    expect(writes).toEqual([{ path: at(`/${id(1)}/end`), body: { endsOn: day(1) } }]);
  });

  it('says that the student was marked after the chosen day, or on the day of a transfer', async () => {
    await setup(PAGE, {
      page: () => student([stay(1, FAJR, day(-2), null)]),
      write: () => problem(409, 'attendance_recorded'),
    });
    await press(text.end);
    await confirm(text.endConfirm);
    expect(dialog().getByRole('alert').textContent).toBe(text.endMarked);
    await confirm(strings.shell.cancel);
    await press(text.transfer);
    fill(dialog(), text.to, NOOR);
    await confirm(text.transfer);
    expect(dialog().getByRole('alert').textContent).toBe(text.transferMarked);
  });

  it.each([
    ['the same day', day(0), [stay(1, FAJR, day(-2), day(1))], true],
    ['another day', day(0), [stay(1, FAJR, day(-2), day(0))], false],
    ['no days, as asked', day(-3), [], true],
    ['no days, when days were asked', day(0), [], false],
  ])('after a lost answer, compares what is saved: %s', async (_label, last, after, done) => {
    let stays = open(day(-2));
    let lost = true;
    await setup(PAGE, {
      page: () => student(stays),
      write: () => {
        if (!lost) return problem(409, 'stale_version');
        lost = false;
        stays = after;
        return null;
      },
    });
    await press(text.end);
    fill(dialog(), text.last, last);
    await confirm(text.endConfirm);
    await confirm(text.endConfirm);
    if (done) expect(screen.queryByRole('dialog')).toBeNull();
    else expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
  });
});

describe('ending a mistake', () => {
  it.each([
    ['names the day that undoes it', -30, true],
    ['says nothing once that day is too far back', -31, false],
  ])('%s', async (_, since, said) => {
    await setup(PAGE, { page: () => student([stay(1, FAJR, day(since), null)]) });
    await press(text.end);
    // The line with any day in it, then with the right one.
    const line = new RegExp(text.mistake('.+'));
    expect(dialog().queryByText(line) !== null).toBe(said);
    expect(dialog().queryByText(text.mistake(formatDay(day(since - 1)))) !== null).toBe(said);
  });
});

describe('ending after another admin transferred the student', () => {
  it.each([
    ['from tomorrow', day(0), [stay(2, NOOR, day(1), null), stay(1, FAJR, day(-2), day(1))]],
    ['from the first day', day(-3), [stay(2, NOOR, day(-2), null)]],
  ])('is never reported as saved: %s', async (_label, last, after) => {
    let stays = [stay(1, FAJR, day(-2), null)];
    await setup(PAGE, {
      page: () => student(stays),
      write: () => {
        stays = after;
        return problem(409, 'stale_version');
      },
    });
    await press(text.end);
    fill(dialog(), text.last, last);
    await confirm(text.endConfirm);
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
    expect(screen.queryByText(adminStrings.saved)).toBeNull();
    await confirm(adminStrings.showCurrent);
    expect(main().getByText('شعبة النور')).toBeTruthy();
  });
});

describe('a section archived meanwhile', () => {
  const PATHS = ['the sheet', 'the form'] as const;
  it.each(PATHS)('is no longer offered, and another one can be chosen: %s', async (where) => {
    let gone = false;
    const { writes } = await setup(where === 'the sheet' ? PAGE : '/people', {
      gone: () => gone,
      write: () => {
        if (gone) return none();
        gone = true;
        return problem(409, 'section_unavailable');
      },
    });
    const sheet = where === 'the sheet';
    const scope = sheet ? dialog : main;
    const label = sheet ? text.section : text.name;
    const send = () =>
      click(
        scope().getByRole('button', {
          name: sheet ? text.enrollConfirm : peopleStrings.saveStudent,
        }),
      );
    if (sheet) await press(text.enroll);
    else {
      await press(peopleStrings.add);
      await click(dialog().getByRole('button', { name: new RegExp(peopleStrings.studentHint) }));
      fill(main(), peopleStrings.fullName, NAME);
      await press(peopleStrings.genders.male);
    }
    fill(scope(), label, FAJR);
    await send();
    expect(options(scope(), label)).not.toContain('شعبة الفجر');
    expect(field(scope(), label).value).toBe('');
    fill(scope(), label, NOOR);
    await send();
    expect(JSON.stringify(writes[1]?.body)).toContain(NOOR);
  });
});

const openForm = async () => {
  await press(peopleStrings.add);
  await click(dialog().getByRole('button', { name: new RegExp(peopleStrings.studentHint) }));
  fill(main(), peopleStrings.fullName, NAME);
  await press(peopleStrings.genders.male);
};

describe('a new student', () => {
  const PARENT = {
    personId: id(5),
    fullName: 'ولي أمر 5',
    children: [],
    section: null,
    account: { status: 'active', awaitingFirstSignIn: false },
  };

  it('is saved in a section from a day, and the question names both', async () => {
    const { writes } = await setup('/people', { parents: [PARENT] });
    await openForm();
    expect(options(main(), text.name)).toEqual([text.none, 'شعبة الفجر', 'شعبة النور']);
    expect(main().queryByLabelText(text.from)).toBeNull();
    fill(main(), text.name, FAJR);
    fill(main(), text.from, day(1));
    await press(peopleStrings.saveStudent);
    expect(main().getByText(text.dayOutside(formatDay(day(-30)), formatDay(day(0))))).toBeTruthy();
    expect(document.activeElement).toBe(field(main(), text.from));
    fill(main(), text.from, day(-1));
    expect(await violations(screen.getByRole('main'))).toEqual([]);
    await press(peopleStrings.linkParent);
    await click(dialog().getByRole('button', { name: /ولي أمر 5/ }));
    await press(peopleStrings.saveStudent);
    expect(
      dialog().getByText(text.sectionAndDay(isolate('شعبة الفجر'), formatDay(day(-1)))),
    ).toBeTruthy();
    await confirm(adminStrings.save);
    expect(writes).toEqual([
      {
        path: 'students',
        body: {
          personId: expect.any(String),
          fullName: NAME,
          gender: 'male',
          guardianIds: [PARENT.personId],
          enrollment: { sectionId: FAJR, startsOn: day(-1) },
        },
      },
    ]);
  });

  it('is saved without a section when none is chosen, also after one was', async () => {
    const { writes } = await setup('/people');
    await openForm();
    fill(main(), text.name, FAJR);
    fill(main(), text.name, '');
    await press(peopleStrings.saveStudent);
    expect(writes[0]?.body).not.toHaveProperty('enrollment');
  });

  it.each([
    ['section_unavailable', 409, text.studentSection],
    ['validation_failed', 422, text.studentRefused],
    ['already_exists', 409, text.studentExists],
  ])('says so after %s, and never that it was saved', async (code, status, message) => {
    const { history } = await setup('/people', { write: () => problem(status, code) });
    await openForm();
    fill(main(), text.name, FAJR);
    await press(peopleStrings.saveStudent);
    expect(main().getByText(message)).toBeTruthy();
    expect(screen.queryByText(peopleStrings.studentSaved)).toBeNull();
    expect(history.path()).toBe('/people/new');
  });
});

describe('a new student whose section was refused', () => {
  const refused = async (after: 'some left' | 'none left' | 'not read' = 'some left') => {
    let first = true;
    const { writes } = await setup('/people', {
      noneLeft: () => !first && after === 'none left',
      sectionsFail: () => !first && after === 'not read',
      write: () => {
        if (!first) return none();
        first = false;
        return problem(409, 'section_unavailable');
      },
    });
    await openForm();
    fill(main(), text.name, FAJR);
    await press(peopleStrings.saveStudent);
    expect(writes).toHaveLength(1);
    return writes;
  };

  it('is asked for another one before anything is sent, and only once', async () => {
    const writes = await refused();
    await press(peopleStrings.saveStudent);
    expect(writes).toHaveLength(1);
    expect(main().getByText(text.sectionMissing)).toBeTruthy();
    expect(document.activeElement).toBe(main().getByLabelText(text.name));
    await press(peopleStrings.saveStudent);
    expect(writes).toHaveLength(2);
    expect(writes[1]?.body).not.toHaveProperty('enrollment');
  });

  it.each(['none left', 'not read'] as const)(
    'is saved without one when there is nothing to choose from: %s',
    async (after) => {
      const writes = await refused(after);
      expect(main().getByText(text.studentSection)).toBeTruthy();
      expect(main().queryByLabelText(text.name)).toBeNull();
      await press(peopleStrings.saveStudent);
      expect(writes).toHaveLength(2);
      expect(writes[1]?.body).not.toHaveProperty('enrollment');
    },
  );

  it('is not asked again after choosing, also after choosing none', async () => {
    const writes = await refused();
    fill(main(), text.name, NOOR);
    fill(main(), text.name, '');
    await press(peopleStrings.saveStudent);
    expect(writes).toHaveLength(2);
    expect(writes[1]?.body).not.toHaveProperty('enrollment');
  });
});

describe('the students’ list', () => {
  it('shows each one’s section, and finds those without one', async () => {
    const { searches } = await setup('/people');
    const [first, second] = main().getAllByRole('listitem');
    expect(first?.textContent).toBe(`${NAME}شعبة الفجر`);
    expect(second?.textContent).toBe(`حمزة${text.none}${text.needsSection}`);
    await press(text.none);
    expect(searches.at(-1)).toMatchObject({ withoutSection: true, withoutGuardian: false });
    await press(peopleStrings.withoutGuardian);
    expect(searches.at(-1)).toMatchObject({ withoutSection: true, withoutGuardian: true });
    // Another list has no sections, and forgets the filters.
    await press(peopleStrings.kinds.parents);
    expect(searches.at(-1)).toMatchObject({ withoutSection: false, withoutGuardian: false });
  });
});

describe('a section’s page', () => {
  const section = (students: SectionPage['students']): SectionPage => ({
    sectionId: FAJR,
    name: 'شعبة الفجر',
    gender: 'male',
    status: 'active',
    groupLink: null,
    version: 1,
    timetable,
    teachers: [],
    students,
  });
  const one = (n: number, startsOn: string, endsOn: string | null) => ({
    personId: id(n),
    fullName: `طالب ${n}`,
    startsOn,
    endsOn,
  });

  it('lists its students, and is not archived while they stay', async () => {
    const students = [one(1, day(-9), null), one(2, day(-9), day(1)), one(3, day(1), null)];
    await setup(`/sections/${FAJR}`, { page: () => section(students) });
    // Today's: the one who starts tomorrow is listed, and not counted.
    expect(main().getByRole('heading', { name: text.studentsTitle(2) })).toBeTruthy();
    const link = main().getByRole('link', { name: /طالب 3/ });
    expect(link.textContent).toBe(`طالب 3${text.startsOn(formatDay(day(1)))}`);
    expect(link.getAttribute('href')).toBe(`/people/${id(3)}`);
    await press(sectionStrings.archive);
    // The one whose last day is today leaves anyway.
    expect(main().getByRole('alert').textContent).toBe(text.inUse(2));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await violations(screen.getByRole('main'))).toEqual([]);
    await press(text.showStudents);
    expect(document.activeElement?.textContent).toBe(text.studentsTitle(2));
  });

  it('can be archived when everyone in it has a last day', async () => {
    await setup(`/sections/${FAJR}`, { page: () => section([one(2, day(-9), day(1))]) });
    await press(sectionStrings.archive);
    expect(dialog().getByText(sectionStrings.archiveBody)).toBeTruthy();
  });

  it('says so when a student joined while the question was open', async () => {
    let students: SectionPage['students'] = [];
    await setup(`/sections/${FAJR}`, {
      page: () => section(students),
      write: () => {
        students = [one(1, day(0), null)];
        return problem(409, 'section_in_use');
      },
    });
    await press(sectionStrings.archive);
    await confirm(sectionStrings.archiveConfirm);
    expect(dialog().getByText(text.inUseNow)).toBeTruthy();
    await confirm(strings.shell.cancel);
    expect(main().getByRole('link', { name: /طالب 1/ })).toBeTruthy();
  });
});

describe('the words', () => {
  it('count students as Arabic does', () => {
    expect([0, 1, 2, 3, 10, 11, 99, 100, 103].map(text.students)).toEqual([
      'بلا طلاب',
      'طالب واحد',
      'طالبان',
      '3 طلاب',
      '10 طلاب',
      '11 طالبًا',
      '99 طالبًا',
      '100 طالب',
      '103 طلاب',
    ]);
    expect(text.inUse(24)).toBe(
      'لا يمكن أرشفة شعبة فيها طلاب. يلزم نقل 24 طالبًا أو إنهاء تسجيلهم أولًا.',
    );
    expect(text.inUse(1)).toBe(
      'لا يمكن أرشفة شعبة فيها طلاب. يلزم نقل طالب واحد أو إنهاء تسجيله أولًا.',
    );
  });

  it('write the year once when two days share it', () => {
    expect(formatFirstDay('2026-02-01', '2026-09-05')).toBe('1 شباط');
    expect(formatFirstDay('2025-12-31', '2026-01-31')).toBe('31 كانون الأول 2025');
  });
});
