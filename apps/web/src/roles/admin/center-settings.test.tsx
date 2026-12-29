// The center's phone and link (T1.1), over the real API wrapper and a fake network: checked before sending,
// saved from the version read, and never over another admin's change.
import { act, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { expect, it } from 'vitest';
import { createApi, type Schemas } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { settle } from '../../testing/settle.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import { CenterSettings } from './center-settings.tsx';
import { AdminQueries } from './queries.tsx';
import { adminStrings } from './strings.ts';

type Settings = Schemas['CenterSettings'];
const PHONE = '+96265550100';
const LINK = 'https://example.com/group';

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

/** A server that keeps the settings; `answer` may speak first. */
async function setup(
  initial: Settings,
  answer: (method: string) => Response | undefined = () => undefined,
) {
  const server = { stored: initial };
  const sent: Settings[] = [];
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    if (asked.method === 'GET') return answer('GET') ?? Response.json(server.stored);
    const body = (await asked.json()) as Settings;
    sent.push(body);
    const special = answer('PUT');
    if (special !== undefined) return special;
    if (body.version !== server.stored.version) return problem(409, 'stale_version');
    server.stored = { ...body, version: body.version + 1 };
    return Response.json(server.stored);
  }) as typeof fetch);
  render(
    <ToastProvider>
      <AdminQueries>
        <CenterSettings api={{ request }} />
      </AdminQueries>
    </ToastProvider>,
  );
  await settle();
  return { server, sent };
}
const phone = () =>
  screen.getByLabelText<HTMLInputElement>(adminStrings.settingsFields.contactPhone);
const link = () => screen.getByLabelText<HTMLInputElement>(adminStrings.centerLink);
const type = (field: HTMLInputElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const press = async (name: string) => {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
  await settle();
};
const EMPTY: Settings = { contactPhone: null, groupLink: null, version: 0 };

it('saves what was typed in its stored form, shows it, and saves again from the new version', async () => {
  const { sent } = await setup(EMPTY);
  type(phone(), '٠٠٩٦٢ ٦ ٥٥٥ ٠١٠٠');
  type(link(), ' https://Example.com/group ');
  await press(adminStrings.save);
  expect(phone().value).toBe(PHONE);
  expect(link().value).toBe(LINK);
  expect(screen.getByText(adminStrings.saved)).toBeTruthy();
  type(link(), '');
  await press(adminStrings.save);
  expect(sent).toEqual([
    { contactPhone: PHONE, groupLink: LINK, version: 0 },
    { contactPhone: PHONE, groupLink: null, version: 1 },
  ]);
});

it('says which field is wrong and sends nothing', async () => {
  const { sent } = await setup(EMPTY);
  type(phone(), '06 555 0100');
  type(link(), 'example.com');
  await press(adminStrings.save);
  expect(screen.getByText(adminStrings.phoneInvalid)).toBeTruthy();
  expect(screen.getByText(adminStrings.linkInvalid)).toBeTruthy();
  expect(document.activeElement).toBe(phone());
  type(phone(), PHONE);
  expect(screen.queryByText(adminStrings.phoneInvalid)).toBeNull();
  await press(adminStrings.save);
  expect(document.activeElement).toBe(link());
  expect(sent).toEqual([]);
});

it('never saves over another admin’s change, and shows it when asked', async () => {
  const { server } = await setup({ contactPhone: PHONE, groupLink: null, version: 1 });
  server.stored = { contactPhone: PHONE, groupLink: LINK, version: 2 };
  type(phone(), '+96265550199');
  await press(adminStrings.save);
  expect(screen.getByRole('alert').textContent).toBe(adminStrings.stale);
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: adminStrings.showCurrent }),
  );
  expect([phone().readOnly, link().readOnly]).toEqual([true, true]);
  await press(adminStrings.showCurrent);
  expect(phone().value).toBe(PHONE);
  expect(link().value).toBe(LINK);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: adminStrings.center }));
  type(phone(), '+96265550199');
  await press(adminStrings.save);
  expect(server.stored).toEqual({ contactPhone: '+96265550199', groupLink: LINK, version: 3 });
});

it.each([
  ['phone', { contactPhone: '+96265550199', groupLink: LINK }],
  ['link', { contactPhone: PHONE, groupLink: 'https://example.com/other' }],
])('does not take another admin’s %s for its own save', async (_field, theirs) => {
  const { server } = await setup(EMPTY);
  server.stored = { ...theirs, version: 1 };
  type(phone(), PHONE);
  type(link(), LINK);
  await press(adminStrings.save);
  expect(screen.getByRole('alert').textContent).toBe(adminStrings.stale);
  expect(server.stored).toEqual({ ...theirs, version: 1 });
});

it('knows its own save when the first answer was lost', async () => {
  let tries = 0;
  const context = await setup(EMPTY, (method) => {
    if (method === 'GET') return undefined;
    tries += 1;
    if (tries > 1) return undefined;
    context.server.stored = { contactPhone: PHONE, groupLink: null, version: 1 };
    throw new TypeError('Failed to fetch');
  });
  type(phone(), PHONE);
  await press(adminStrings.save);
  expect(screen.getByText(strings.errors.offline)).toBeTruthy();
  await press(adminStrings.save);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(adminStrings.saved)).toBeTruthy();
});

it('saves what was added after saves whose answers were lost, and blames nobody', async () => {
  let tries = 0;
  const context = await setup(EMPTY, (method) => {
    if (method === 'GET') return undefined;
    tries += 1;
    if (tries > 2) return undefined;
    // The first try is stored; the second never arrives.
    context.server.stored = { contactPhone: PHONE, groupLink: null, version: 1 };
    throw new TypeError('Failed to fetch');
  });
  type(phone(), PHONE);
  await press(adminStrings.save);
  type(link(), LINK);
  await press(adminStrings.save);
  await press(adminStrings.save);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(context.server.stored).toEqual({ contactPhone: PHONE, groupLink: LINK, version: 2 });
});

it('says why it could not load, and reads again', async () => {
  let failing = true;
  await setup({ ...EMPTY, contactPhone: PHONE, version: 1 }, (method) =>
    method === 'GET' && failing ? problem(500, 'internal_error') : undefined,
  );
  expect(screen.getByRole('alert')).toBeTruthy();
  failing = false;
  await press(strings.errors.retry);
  expect(phone().value).toBe(PHONE);
});

it('has no axe violation, with errors showing', async () => {
  await setup(EMPTY);
  type(phone(), 'x');
  await press(adminStrings.save);
  const { violations } = await act(() =>
    axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    }),
  );
  expect(violations).toEqual([]);
});
