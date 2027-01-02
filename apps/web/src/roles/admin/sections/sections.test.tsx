// The sections' pages in the admin's layout, over the real API wrapper and a fake network (T1.2): what is
// asked, what shows, and what a refusal or a lost answer leads to. Synthetic data only.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, type Schemas } from '../../../platform/api/client.ts';
import { formatDay } from '../../../platform/i18n/days.ts';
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
import { peopleStrings } from '../people/strings.ts';
import { adminStrings } from '../strings.ts';
import type { SectionList, SectionPage, Slot } from './sections-api.ts';
import { sectionStrings as text } from './strings.ts';

const id = (n: number) => n.toString(16).padStart(32, '0');
const SECTION = id(1);
const TEACHER = { personId: id(7), fullName: 'معلم 1' };
const NAME = 'شعبة الفجر';
const ADMIN: Schemas['CurrentUser'] = {
  personId: 'a'.repeat(32),
  fullName: 'مدير تجريبي',
  gender: null,
  activeRole: 'admin',
  roles: ['admin'],
  mustChangePassword: false,
};
const four = (...days: number[]): Slot[] =>
  days.map((weekday) => ({ weekday, startsMinute: 960, endsMinute: 1050 }));
const NO_TIMES: SectionPage['timetable'] = {
  current: [],
  upcoming: null,
  earliestStart: '2027-01-05',
};
const section = (rest: Partial<SectionPage> = {}): SectionPage => ({
  sectionId: SECTION,
  name: NAME,
  gender: 'male',
  status: 'active',
  groupLink: null,
  version: 3,
  timetable: NO_TIMES,
  teachers: [],
  students: [],
  ...rest,
});
type Listed = SectionList['sections'][number];
const listed = (n: number, name: string, rest: Partial<Listed> = {}): Listed => ({
  sectionId: id(n),
  name,
  gender: 'male',
  status: 'active',
  timetable: NO_TIMES,
  teachers: 1,
  students: 0,
  ...rest,
});

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const none = () => new Response(null, { status: 204 });
const saved = () => Response.json({ saved: true, clashes: [] });

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}
type Answer = (sent: Sent) => Response | null;

/** `write` answers what is not a read of the sections; null is a lost answer. */
async function setup(
  path: string,
  {
    sections = [],
    page = section,
    write = none,
  }: {
    sections?: Listed[] | (() => Response);
    page?: () => SectionPage | Response;
    write?: Answer;
  } = {},
) {
  const sent: Sent[] = [];
  const real = createApi('https://app.example', () => undefined, (async (request: Request) => {
    const raw = await request.text();
    const { pathname } = new URL(request.url);
    const one = {
      method: request.method,
      path: pathname.replace('/api/admin/', ''),
      body: raw === '' ? null : JSON.parse(raw),
    };
    sent.push(one);
    if (one.path === 'people/search') {
      const account = { status: 'active', awaitingFirstSignIn: false };
      return Response.json({
        total: 2,
        awaitingFirstSignIn: 0,
        people: [
          { ...TEACHER, children: [], account },
          {
            personId: id(8),
            fullName: 'معلم 2',
            children: [],
            account: { ...account, status: 'disabled' },
          },
        ],
      });
    }
    if (one.method === 'GET') {
      if (one.path === 'sections') {
        return typeof sections === 'function' ? sections() : Response.json({ sections });
      }
      if (one.path.endsWith('/class-sessions')) return Response.json({ sessions: [] });
      const answer = page();
      return answer instanceof Response ? answer : Response.json(answer);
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
  const writes = () =>
    sent.filter(({ method, path: at }) => method !== 'GET' && at !== 'people/search');
  return { api, history, sent, writes };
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
const isOn = (name: string) =>
  dialog().getByRole('button', { name }).getAttribute('aria-pressed') === 'true';
const violations = async (of: Element) =>
  (await axe.run(of, { rules: { 'color-contrast': { enabled: false } } })).violations;

// The pages load on demand: once here, so no test waits for the import.
beforeEach(async () => {
  await Promise.all([import('./pages.tsx'), import('./section-sheets.tsx')]);
});
afterEach(() => vi.restoreAllMocks());

describe('the list', () => {
  it('says when each section meets and which one has no teacher, and keeps the archived apart', async () => {
    const { history } = await setup('/sections', {
      sections: [
        listed(1, NAME, { students: 24, timetable: { ...NO_TIMES, current: four(0, 1, 3) } }),
        listed(2, 'شعبة النور', {
          students: 3,
          timetable: { ...NO_TIMES, upcoming: { from: '2027-01-05', slots: four(2) } },
        }),
        listed(3, 'شعبة الهدى', { teachers: 0 }),
        listed(4, 'شعبة قديمة', { status: 'archived', teachers: 0 }),
      ],
    });
    const rows = () =>
      main()
        .getAllByRole('listitem')
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      `${NAME}24 طالبًا · الأحد والاثنين والأربعاء، 16:00`,
      'شعبة النور3 طلاب · الثلاثاء، 16:00',
      `شعبة الهدىبلا طلاب · ${text.noTimes}${text.needsTeacher}`,
    ]);
    expect(await violations(screen.getByRole('main'))).toEqual([]);
    await click(main().getByRole('link', { name: text.archivedCount(1) }));
    expect(history.path()).toBe('/sections/archived');
    expect(rows()).toEqual(['شعبة قديمة']);
    expect(document.activeElement?.textContent).toBe(text.archivedTitle);
    expect(main().queryByRole('button', { name: text.add })).toBeNull();
    await click(main().getByRole('link', { name: adminStrings.back }));
    expect(history.path()).toBe('/sections');
  });

  it('offers to add the first one, and to try a failed read again', async () => {
    let fails = true;
    await setup('/sections', {
      sections: () => (fails ? problem(500, 'internal_error') : Response.json({ sections: [] })),
    });
    expect(main().getByRole('alert').textContent).toContain(strings.errors.unexpected);
    fails = false;
    await press(strings.errors.retry);
    expect(main().getByText(text.empty)).toBeTruthy();
    expect(main().queryByText(text.archivedTitle)).toBeNull();
    await press(text.addSection);
    expect(dialog().getByRole('heading', { name: text.newTitle })).toBeTruthy();
  });

  it('takes the place of another page of the admin’s', async () => {
    await import('../people/pages.tsx');
    const { history } = await setup('/people');
    act(() => history.push('/sections'));
    await settle();
    expect(main().getByText(text.empty)).toBeTruthy();
  });

  it('sends an unknown address back to the list', async () => {
    const { history } = await setup('/sections/nothing');
    expect(history.path()).toBe('/sections');
  });
});

describe('a new section', () => {
  const complete = () => {
    fill(text.name, `  ${NAME}  `);
    fireEvent.click(dialog().getByRole('button', { name: text.genders.female }));
  };

  it('asks for a name and who it is for, then opens its page', async () => {
    const { history, writes } = await setup('/sections');
    await press(text.add);
    await confirm(text.create);
    expect(dialog().getByText(text.nameMissing)).toBeTruthy();
    expect(dialog().getByText(text.genderMissing)).toBeTruthy();
    expect(document.activeElement).toBe(dialog().getByLabelText(text.name));
    fill(text.link, 'http://example.com');
    complete();
    await confirm(text.create);
    expect(dialog().getByText(adminStrings.linkInvalid)).toBeTruthy();
    expect(writes()).toEqual([]);
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    fill(text.link, 'https://example.com/g');
    await confirm(text.create);
    const [created] = writes().map((one) => one.body as { sectionId: string });
    const { sectionId, ...body } = created ?? { sectionId: '' };
    expect(body).toEqual({ name: NAME, gender: 'female', groupLink: 'https://example.com/g' });
    expect(history.path()).toBe(`/sections/${sectionId}`);
  });

  const made = (rest: Partial<SectionPage> = {}) =>
    section({ name: NAME, gender: 'female', version: 1, ...rest });

  it('keeps what was typed when the name is taken, and never makes two after a lost answer', async () => {
    const answers = [problem(409, 'name_taken'), null, problem(409, 'already_exists')];
    const { history, writes } = await setup('/sections', {
      page: made,
      write: () => answers.shift() ?? null,
    });
    await press(text.add);
    complete();
    await confirm(text.create);
    expect(dialog().getByRole('alert').textContent).toBe(text.nameTaken);
    await confirm(text.create);
    expect(dialog().getByRole('alert').textContent).toBe(strings.errors.offline);
    await confirm(text.create);
    const ids = writes().map(({ body }) => (body as { sectionId: string }).sectionId);
    expect(new Set(ids).size).toBe(1);
    expect(history.path()).toBe(`/sections/${ids[0]}`);
    expect(writes()).toHaveLength(3);
  });

  it('says so when another admin changed the section whose creation it lost sight of', async () => {
    const answers = [null, problem(409, 'already_exists'), problem(409, 'stale_version')];
    const { history, writes } = await setup('/sections', {
      page: () => made({ name: 'شعبة المغرب', version: 2 }),
      write: () => answers.shift() ?? null,
    });
    await press(text.add);
    complete();
    await confirm(text.create);
    fill(text.name, 'شعبة العصر');
    await confirm(text.create);
    expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
    expect(history.path()).toBe('/sections');
    expect(writes().at(-1)).toMatchObject({ method: 'PUT', body: { version: 1 } });
  });

  it('corrects the section it had already made', async () => {
    const answers = [null, problem(409, 'already_exists'), none()];
    const { history, writes } = await setup('/sections', {
      page: made,
      write: () => answers.shift() ?? null,
    });
    await press(text.add);
    complete();
    await confirm(text.create);
    fill(text.name, 'شعبة العصر');
    await confirm(text.create);
    const last = writes().at(-1);
    expect(last).toMatchObject({
      method: 'PUT',
      body: { name: 'شعبة العصر', gender: 'female', groupLink: null, version: 1 },
    });
    expect(history.path()).toBe(`/${last?.path}`);
  });

  it('shows in the list after a lost answer, once the admin goes back to it', async () => {
    let sections: Listed[] = [];
    await setup('/sections', {
      sections: () => Response.json({ sections }),
      write: () => null,
    });
    await press(text.add);
    complete();
    await confirm(text.create);
    sections = [listed(1, NAME)];
    await confirm(strings.shell.cancel);
    expect(main().getByRole('link', { name: new RegExp(NAME) })).toBeTruthy();
  });
});

describe('a section’s page', () => {
  it('shows the times in force, the ones to come, the teachers and the link', async () => {
    await setup(`/sections/${SECTION}`, {
      page: () =>
        section({
          groupLink: 'https://example.com/g',
          teachers: [TEACHER],
          timetable: {
            current: [...four(0, 1), { weekday: 4, startsMinute: 1380, endsMinute: 1440 }],
            upcoming: { from: '2027-02-01', slots: four(2) },
            earliestStart: '2027-01-05',
          },
        }),
    });
    for (const shown of [
      'الأحد والاثنين',
      'الخميس',
      '23:00 إلى 00:00',
      text.upcoming(formatDay('2027-02-01')),
      'الثلاثاء',
    ]) {
      expect(main().getByText(shown), shown).toBeTruthy();
    }
    expect(formatDay('2027-02-01')).toContain('2027');
    expect(main().getAllByText('16:00 إلى 17:30')).toHaveLength(2);
    const link = main().getByRole('link', { name: text.linkOf });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(main().getByRole('link', { name: TEACHER.fullName }).getAttribute('href')).toBe(
      `/people/${TEACHER.personId}`,
    );
    expect(await violations(screen.getByRole('main'))).toEqual([]);
  });

  it('is only read once it is archived', async () => {
    await setup(`/sections/${SECTION}`, {
      page: () => section({ status: 'archived', timetable: { ...NO_TIMES, current: four(0) } }),
    });
    expect(main().getByText(text.archived)).toBeTruthy();
    expect(main().getByText('16:00 إلى 17:30')).toBeTruthy();
    expect(main().queryAllByRole('button')).toEqual([]);
  });

  it('corrects its details from the version it shows', async () => {
    const { writes } = await setup(`/sections/${SECTION}`);
    await press(text.edit);
    fill(text.name, 'شعبة العصر');
    await confirm(adminStrings.save);
    expect(writes()).toEqual([
      {
        method: 'PUT',
        path: `sections/${SECTION}`,
        body: { name: 'شعبة العصر', gender: 'male', groupLink: null, version: 3 },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.saved)).toBeTruthy();
  });

  it('says when another admin changed it first, and shows what is there now', async () => {
    let now = section();
    await setup(`/sections/${SECTION}`, {
      page: () => now,
      write: () => problem(409, 'stale_version'),
    });
    await press(text.edit);
    now = section({ name: 'شعبة المغرب', version: 4 });
    fill(text.name, 'شعبة العصر');
    await confirm(adminStrings.save);
    expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
    await confirm(adminStrings.showCurrent);
    expect(main().getByRole('heading', { name: 'شعبة المغرب' })).toBeTruthy();
  });

  it('takes a conflict with its own lost answer for a success', async () => {
    let now = section();
    const answers = [null, problem(409, 'stale_version')];
    await setup(`/sections/${SECTION}`, {
      page: () => now,
      write: () => answers.shift() ?? null,
    });
    await press(text.edit);
    fill(text.name, 'شعبة العصر');
    await confirm(adminStrings.save);
    now = section({ name: 'شعبة العصر', version: 4 });
    await confirm(adminStrings.save);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main().getByRole('heading', { name: 'شعبة العصر' })).toBeTruthy();
  });
});

describe('the times', () => {
  const path = `/sections/${SECTION}`;
  const open = (label: string = text.setTimes) => press(label);

  it('need a day, two hours in order, and a day that is not too early', async () => {
    const { writes } = await setup(path, { write: saved });
    await open();
    await confirm(text.saveTimes);
    expect(dialog().getByText(text.dayMissing)).toBeTruthy();
    expect(dialog().getByText(text.timeMissing)).toBeTruthy();
    await confirm('الأربعاء');
    await confirm('الأحد');
    fill(text.from, '17:30');
    fill(text.to, '16:00');
    await confirm(text.saveTimes);
    expect(dialog().getByText(text.endsFirst)).toBeTruthy();
    fill(text.from, '16:00');
    fill(text.to, '17:30');
    fill(text.startsOn, '2027-01-04');
    await confirm(text.saveTimes);
    expect(document.activeElement).toBe(dialog().getByLabelText(text.startsOn));
    expect(writes()).toEqual([]);
    expect(await violations(screen.getByRole('dialog'))).toEqual([]);
    fill(text.startsOn, '2027-01-05');
    await confirm(text.saveTimes);
    expect(writes()).toEqual([
      {
        method: 'PUT',
        path: `sections/${SECTION}/schedule`,
        body: {
          version: 3,
          from: '2027-01-05',
          slots: four(0, 3),
          acceptClashes: false,
          acceptVoided: false,
        },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('start from the edit that is still to come, and midnight ends a day', async () => {
    const { writes } = await setup(path, {
      write: saved,
      page: () =>
        section({
          timetable: {
            current: four(0),
            upcoming: {
              from: '2027-02-01',
              slots: [{ weekday: 2, startsMinute: 1380, endsMinute: 1440 }],
            },
            earliestStart: '2027-01-05',
          },
        }),
    });
    await open(text.editTimes);
    expect([isOn('الأحد'), isOn('الثلاثاء')]).toEqual([false, true]);
    await confirm(text.saveTimes);
    expect(writes()[0]?.body).toMatchObject({
      from: '2027-02-01',
      slots: [{ weekday: 2, startsMinute: 1380, endsMinute: 1440 }],
    });
  });

  it('ask again when a teacher has another section then, and only for the hours that were shown', async () => {
    const clash = {
      teacherId: TEACHER.personId,
      teacherName: TEACHER.fullName,
      sectionName: 'شعبة النور',
      weekday: 1,
      startsMinute: 1080,
      endsMinute: 1140,
    };
    const { writes } = await setup(path, {
      page: () => section({ timetable: { ...NO_TIMES, current: four(1) } }),
      write: ({ body }) =>
        (body as { acceptClashes: boolean }).acceptClashes
          ? saved()
          : Response.json({ saved: false, clashes: [clash] }),
    });
    await open(text.editTimes);
    await confirm(text.saveTimes);
    expect(dialog().getByRole('alert').textContent).toBe(
      `${text.clash(isolate(TEACHER.fullName), isolate('شعبة النور'), 'الاثنين', '18:00 إلى 19:00')}${text.clashHint}`,
    );
    fill(text.to, '18:30');
    expect(dialog().queryByRole('alert')).toBeNull();
    await confirm(text.saveTimes);
    await confirm(text.saveAnyway);
    expect(writes().map(({ body }) => (body as { acceptClashes: boolean }).acceptClashes)).toEqual([
      false,
      false,
      true,
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('are asked for when the days have different ones, so none is dropped unseen', async () => {
    const { writes } = await setup(path, {
      page: () =>
        section({
          timetable: {
            ...NO_TIMES,
            current: [...four(0), { weekday: 2, startsMinute: 1080, endsMinute: 1140 }],
          },
        }),
    });
    await open(text.editTimes);
    expect([isOn('الأحد'), isOn('الثلاثاء')]).toEqual([true, true]);
    await confirm(text.saveTimes);
    const starts = dialog().getByLabelText(text.from);
    expect(document.activeElement).toBe(starts);
    expect(starts.getAttribute('aria-invalid')).toBe('true');
    expect(writes()).toEqual([]);
  });

  it.each([
    ['other days', { from: '2027-01-05', slots: four(1) }, null],
    ['another first day', { from: '2027-01-06', slots: four(0) }, null],
    ['the same hours, in force from a day that was not asked', null, four(0)],
  ])('are a conflict when what is there has %s', async (_label, upcoming, current) => {
    let now = section();
    await setup(path, { page: () => now, write: () => problem(409, 'stale_version') });
    await open();
    await confirm('الأحد');
    fill(text.from, '16:00');
    fill(text.to, '17:30');
    now = section({ version: 4, timetable: { ...NO_TIMES, upcoming, current: current ?? [] } });
    await confirm(text.saveTimes);
    expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
    // Nothing can be changed any more, only looked at.
    await confirm('الأحد');
    expect(isOn('الأحد')).toBe(true);
  });

  it('take a conflict for a success only when the times are the ones that were sent', async () => {
    let now = section();
    await setup(path, { page: () => now, write: () => problem(409, 'stale_version') });
    await open();
    await confirm('الأحد');
    fill(text.from, '16:00');
    fill(text.to, '17:30');
    now = section({
      version: 4,
      timetable: { ...NO_TIMES, upcoming: { from: '2027-01-05', slots: four(1) } },
    });
    await confirm(text.saveTimes);
    expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
    await confirm(adminStrings.showCurrent);
    await open(text.editTimes);
    now = section({
      version: 5,
      timetable: { ...NO_TIMES, upcoming: { from: '2027-01-05', slots: four(1) } },
    });
    await confirm(text.saveTimes);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the teachers', () => {
  const path = `/sections/${SECTION}`;

  it('are chosen from the active ones, after a word about what they will see', async () => {
    const answers = [
      problem(409, 'teacher_unavailable'),
      Response.json({
        saved: false,
        clashes: [
          {
            teacherId: TEACHER.personId,
            teacherName: TEACHER.fullName,
            sectionName: 'شعبة النور',
            ...four(0)[0],
          },
        ],
      }),
      saved(),
    ];
    let now = section();
    const { writes } = await setup(path, { page: () => now, write: () => answers.shift() ?? null });
    await press(text.assign);
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: /معلم 2/ }).disabled).toBe(true);
    await confirm(TEACHER.fullName);
    expect(
      dialog().getByRole('heading', {
        name: text.assignTitle(isolate(TEACHER.fullName), isolate(NAME)),
      }),
    ).toBeTruthy();
    expect(dialog().getByText(text.assignBody)).toBeTruthy();
    await confirm(text.assignConfirm);
    expect(dialog().getByRole('alert').textContent).toBe(text.teacherUnavailable);
    await confirm(text.assignConfirm);
    expect(dialog().getByText(text.clashHint)).toBeTruthy();
    expect(screen.queryByText(adminStrings.saved)).toBeNull();
    now = section({ teachers: [TEACHER] });
    await confirm(text.assignAnyway);
    expect(writes().map(({ path: at, body }) => [at, body])).toEqual(
      [false, false, true].map((acceptClashes) => [
        `sections/${SECTION}/teachers/${TEACHER.personId}`,
        { acceptClashes },
      ]),
    );
    expect(main().getByRole('link', { name: TEACHER.fullName })).toBeTruthy();
  });

  it('are assigned only after the admin’s own password when the server asks for it', async () => {
    // The password got old while the admin thought about the clash: what they accepted stays accepted.
    const clash = {
      teacherId: TEACHER.personId,
      teacherName: TEACHER.fullName,
      sectionName: NAME,
      ...four(0)[0],
    };
    const answers = [
      Response.json({ saved: false, clashes: [clash] }),
      problem(403, 'reauth_required'),
      saved(),
    ];
    const { api, writes } = await setup(path, { write: () => answers.shift() ?? null });
    api.reauth.mockResolvedValue(ok(ADMIN));
    await press(text.assign);
    await confirm(TEACHER.fullName);
    await confirm(text.assignConfirm);
    await confirm(text.assignAnyway);
    const password = dialog().getByLabelText(adminStrings.currentPassword);
    expect(document.activeElement).toBe(password);
    fireEvent.change(password, { target: { value: 'synthetic password' } });
    await confirm(text.assignAnyway);
    expect(api.reauth).toHaveBeenCalledWith('synthetic password');
    expect(writes().map(({ body }) => body)).toEqual(
      [false, true, true].map((acceptClashes) => ({ acceptClashes })),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('are removed after a question, and the focus stays on the page', async () => {
    let now = section({ teachers: [TEACHER] });
    const { writes } = await setup(path, { page: () => now });
    await press(text.removeNamed(isolate(TEACHER.fullName)));
    expect(dialog().getByText(text.removeBody)).toBeTruthy();
    now = section();
    await confirm(text.remove);
    expect(writes()).toEqual([
      { method: 'DELETE', path: `sections/${SECTION}/teachers/${TEACHER.personId}`, body: null },
    ]);
    expect(main().getByText(text.noTeacher)).toBeTruthy();
  });

  it('keep their role while they teach, and the page says why', async () => {
    const person = {
      ...TEACHER,
      gender: 'male',
      version: 1,
      student: false,
      guardians: [],
      children: [],
      account: {
        loginCode: '48217360',
        status: 'active',
        awaitingFirstSignIn: false,
        roles: ['teacher', 'parent'],
      },
    };
    await Promise.all([import('../people/pages.tsx'), import('../people/account-sheets.tsx')]);
    await setup(`/people/${TEACHER.personId}`, {
      page: () => Response.json(person),
      write: () => problem(409, 'role_in_use'),
    });
    await press(adminStrings.roleNames.teacher);
    await confirm(peopleStrings.revoke);
    expect(dialog().getByRole('alert').textContent).toBe(peopleStrings.teachingRole);
  });
});

it('does not take another admin’s correction for its own, or for an archive', async () => {
  let now = section();
  await setup(`/sections/${SECTION}`, {
    page: () => now,
    write: () => problem(409, 'stale_version'),
  });
  await press(text.edit);
  fill(text.name, 'شعبة العصر');
  now = section({ name: 'شعبة العصر', gender: 'female', version: 4 });
  await confirm(adminStrings.save);
  expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
  await confirm(adminStrings.showCurrent);
  await press(text.archive);
  await confirm(text.archiveConfirm);
  expect(dialog().getByRole('alert').textContent).toBe(adminStrings.stale);
});

it('archives a section after saying what ends, also when the answer was lost', async () => {
  let now = section({ teachers: [TEACHER] });
  const answers = [null, problem(409, 'stale_version')];
  const { writes } = await setup(`/sections/${SECTION}`, {
    page: () => now,
    write: () => answers.shift() ?? null,
  });
  await press(text.archive);
  expect(dialog().getByText(text.archiveBody)).toBeTruthy();
  await confirm(text.archiveConfirm);
  now = section({ status: 'archived', version: 4 });
  await confirm(text.archiveConfirm);
  expect(writes()[0]).toEqual({
    method: 'POST',
    path: `sections/${SECTION}/archive`,
    body: { version: 3 },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(main().getByText(text.archived)).toBeTruthy();
});
