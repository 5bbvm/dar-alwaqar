import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminList,
  CurrentUser,
  LatestBackup,
  SecurityNotice,
} from '../../platform/api/client.ts';
import { createApi } from '../../platform/api/client.ts';
import { formatDateTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { fakeApi, offline, ok, problem } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { fakePush } from '../../testing/push.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import AdminLayout from './layout.tsx';
import { personName } from './names.ts';
import { describeNotice } from './notices.tsx';
import { adminStrings } from './strings.ts';

// Synthetic people: the signed-in admin, another admin, and an account that is not an admin.
const SELF = 'a'.repeat(32);
const PEER = 'b'.repeat(32);
const OTHER = 'c'.repeat(32);
const PEER_NAME = 'مشرف تجريبي';
const USER: CurrentUser = {
  personId: SELF,
  fullName: 'مدير تجريبي',
  gender: null,
  activeRole: 'admin',
  roles: ['admin'],
  mustChangePassword: false,
};
const ADMINS: AdminList = {
  admins: [
    { personId: SELF, fullName: 'مدير تجريبي', self: true },
    { personId: PEER, fullName: PEER_NAME, self: false },
  ],
};
const AT = Date.UTC(2026, 11, 11, 6, 14);
const notice = (id: number, rest: Partial<SecurityNotice> & Pick<SecurityNotice, 'action'>) =>
  ({ id, actorId: null, subjectId: SELF, occurredAt: AT, details: {}, ...rest }) as SecurityNotice;
const BACKUP: LatestBackup = {
  latest: {
    key: 'exports/v2/2026-12-11T00-00-09Z-0a1b2c3d/manifest.json',
    takenAt: AT,
    fileName: '2026-12-11T00-00-09Z-0a1b2c3d.tar',
    sizeBytes: 1_250_000,
  },
  stale: false,
};
const RESET = notice(1, { action: 'mfa.reset_by_peer', actorId: PEER, subjectId: OTHER });
const FAILURES = notice(2, {
  action: 'account.failure_pattern',
  details: { windowFailures: 7, windowStartedAt: AT },
});

const MEMBERS = ADMINS.admins.map((admin) => ({
  ...admin,
  status: 'active',
  secondFactor: true,
  reissuable: false,
}));

function setup(
  path: string,
  prepare?: (api: ReturnType<typeof fakeApi>) => void,
  members: readonly unknown[] = MEMBERS,
) {
  // Of the calls through the wrapper only the list of the admins is answered here, not the center's settings.
  const memberReads = vi.fn();
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    if (!asked.url.endsWith('/admins/members')) return new Promise(() => undefined);
    memberReads();
    return Response.json({ admins: members });
  }) as typeof fetch);
  const api = { ...fakeApi(), request };
  api.admins.mockResolvedValue(ok(ADMINS));
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  api.latestBackup.mockResolvedValue(ok(BACKUP));
  prepare?.(api);
  const history = createMemoryHistory(path);
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={USER}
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
  return { api, history, memberReads };
}
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const button = (name: string) => screen.getByRole('button', { name });

describe('names (design 4.6)', () => {
  it('names the caller, the admins, anyone else and the system', () => {
    expect(personName(SELF, SELF, ADMINS.admins)).toBe(adminStrings.you);
    expect(personName(PEER, SELF, ADMINS.admins)).toBe(PEER_NAME);
    expect(personName(OTHER, SELF, ADMINS.admins)).toBe(adminStrings.userAccount);
    expect(personName(null, SELF, ADMINS.admins)).toBe(adminStrings.system);
  });
});

describe('describing a notice (design 4.6)', () => {
  const name = (id: string | null) => personName(id, SELF, ADMINS.admins);

  it.each([
    [
      notice(1, {
        action: 'account.failure_pattern',
        details: { windowFailures: 5, windowStartedAt: AT },
      }),
      adminStrings.noticeTitles['account.failure_pattern'],
      adminStrings.failures(5),
    ],
    [
      notice(1, {
        action: 'mfa.failure_pattern',
        details: { factor: 'code', windowFailures: 9, windowStartedAt: AT },
      }),
      adminStrings.noticeTitles['mfa.failure_pattern'],
      `${adminStrings.failures(9)} · ${adminStrings.failuresFactor.code}`,
    ],
    [notice(1, { action: 'mfa.login_totp' }), adminStrings.noticeTitles['mfa.login_totp'], null],
    [
      notice(1, { action: 'mfa.enrolled', details: { passkeys: 1, totp: true } }),
      adminStrings.noticeTitles['mfa.enrolled'],
      null,
    ],
    [
      notice(1, { action: 'mfa.recovery_used', details: { kind: 'recovery', remaining: 8 } }),
      adminStrings.noticeTitles['mfa.recovery_used'],
      adminStrings.codesRemaining(8),
    ],
    [
      notice(1, { action: 'mfa.recovery_used', details: { kind: 'enrolment', remaining: 0 } }),
      adminStrings.enrolmentCodeUsed,
      null,
    ],
    [
      RESET,
      adminStrings.noticeTitles['mfa.reset_by_peer'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, {
        action: 'admin.roles_changed',
        actorId: PEER,
        details: { change: 'granted', role: 'teacher' },
      }),
      adminStrings.noticeTitles['admin.roles_changed'],
      `أُضيف دور: معلم · ${adminStrings.noticeBy(isolate(PEER_NAME))}`,
    ],
    [
      notice(1, {
        action: 'admin.roles_changed',
        actorId: PEER,
        details: { change: 'revoked', role: 'parent' },
      }),
      adminStrings.noticeTitles['admin.roles_changed'],
      `أُزيل دور: ولي أمر · ${adminStrings.noticeBy(isolate(PEER_NAME))}`,
    ],
    [
      notice(1, { action: 'admin.reissued', actorId: PEER, details: {} }),
      adminStrings.noticeTitles['admin.reissued'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'admin.removed', actorId: PEER, details: {} }),
      adminStrings.noticeTitles['admin.removed'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'admin.disabled', actorId: PEER, details: {} }),
      adminStrings.noticeTitles['admin.disabled'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'admin.enabled', actorId: PEER, details: {} }),
      adminStrings.noticeTitles['admin.enabled'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'admin.added', actorId: PEER, details: { person: 'new' } }),
      adminStrings.noticeTitles['admin.added'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'admin.renamed', actorId: PEER, details: {} }),
      adminStrings.noticeTitles['admin.renamed'],
      adminStrings.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'mfa.break_glass', details: { origin: 'maintenance' } }),
      adminStrings.noticeTitles['mfa.break_glass'],
      null,
    ],
    [
      notice(1, {
        action: 'backup.downloaded',
        details: { takenAt: AT, bytes: 5, sha256: 'ab'.repeat(32) },
      }),
      adminStrings.noticeTitles['backup.downloaded'],
      null,
    ],
    [
      notice(1, { action: 'mfa.enrolled', details: null }),
      adminStrings.unreadableTitle,
      adminStrings.unreadableDetail,
    ],
    [
      notice(1, {
        action: 'service.errors',
        details: { errors: 14, appErrors: 3, windowMinutes: 60 },
      }),
      adminStrings.noticeTitles['service.errors'],
      adminStrings.serverErrors(14, 3),
    ],
    [
      notice(1, {
        action: 'service.errors',
        details: { errors: 10, appErrors: 0, windowMinutes: 60 },
      }),
      adminStrings.noticeTitles['service.errors'],
      adminStrings.serverErrors(10, 0),
    ],
    [
      notice(1, {
        action: 'settings.updated',
        actorId: PEER,
        details: { fields: ['contactPhone', 'groupLink'] },
      }),
      adminStrings.noticeTitles['settings.updated'],
      `تغيّر: هاتف المركز، رابط المجموعة · من: ${isolate(PEER_NAME)}`,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'backup_missing' } }),
      adminStrings.alertTitles.backup_missing,
      adminStrings.alertDetails.backup_missing,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'audit_digest' } }),
      adminStrings.alertTitles.audit_digest,
      adminStrings.alertDetails.audit_digest,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'erasure_ledger' } }),
      adminStrings.alertTitles.erasure_ledger,
      adminStrings.alertDetails.erasure_ledger,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'alerting' } }),
      adminStrings.alertTitles.alerting,
      adminStrings.alertDetails.alerting,
    ],
  ])('%#: titles and details each action', (item, title, detail) => {
    expect(describeNotice(item, name)).toEqual({ title, detail });
  });
});

describe('the notices page (design 4.6)', () => {
  it('lists the unseen notices, oldest first, with names and the centre time', async () => {
    setup('/inbox', (api) =>
      api.notices.mockResolvedValue(ok({ notices: [RESET, FAILURES], more: false })),
    );
    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(2);
    const [first, second] = items as [HTMLElement, HTMLElement];
    expect(within(first).getByText(adminStrings.noticeTitles['mfa.reset_by_peer'])).toBeTruthy();
    expect(
      within(first).getByText(adminStrings.noticeAccount(isolate(adminStrings.userAccount))),
    ).toBeTruthy();
    expect(within(first).getByText(adminStrings.noticeBy(isolate(PEER_NAME)))).toBeTruthy();
    expect(within(first).getByText(formatDateTime(new Date(AT)))).toBeTruthy();
    expect(
      within(second).getByText(adminStrings.noticeAccount(isolate(adminStrings.you))),
    ).toBeTruthy();
    expect(screen.queryByText(adminStrings.noticesMore)).toBeNull();
  });

  it('shows a system notice without an account line (D-109)', async () => {
    const SYSTEM = notice(3, { action: 'service.alert', details: { kind: 'backup_missing' } });
    setup('/inbox', (api) =>
      api.notices.mockResolvedValue(ok({ notices: [SYSTEM, RESET], more: false })),
    );
    const [system, reset] = await screen.findAllByRole('listitem');
    expect(
      within(system as HTMLElement).getByText(adminStrings.alertTitles.backup_missing),
    ).toBeTruthy();
    expect(system?.textContent).not.toContain(adminStrings.noticeAccount('').trim().slice(0, 4));
    expect(reset?.textContent).toContain(adminStrings.noticeAccount('').trim().slice(0, 4));
  });

  it('reads the notices again on each opening, and marks nothing by opening', async () => {
    const { api } = setup('/', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })),
    );
    await waitFor(() => expect(api.notices).toHaveBeenCalledOnce());
    await click(screen.getByRole('link', { name: strings.shell.notifications }));
    await screen.findByText(adminStrings.noticeTitles['account.failure_pattern']);
    expect(api.notices).toHaveBeenCalledTimes(2);
    expect(api.noticesSeen).not.toHaveBeenCalled();
  });

  it('marks only what was shown, then shows the next page with «توجد تنبيهات أخرى»', async () => {
    const { api } = setup('/inbox', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [RESET], more: true })),
    );
    expect(await screen.findByText(adminStrings.noticesMore)).toBeTruthy();
    api.noticesSeen.mockResolvedValueOnce(ok({ seenUpTo: 1 }));
    api.notices.mockResolvedValue(ok({ notices: [], more: false }));
    await click(button(adminStrings.markAllSeen));
    expect(api.noticesSeen).toHaveBeenCalledWith(1);
    expect(await screen.findByText(adminStrings.noticesEmpty)).toBeTruthy();
  });

  it('keeps the list when marking fails, and says why', async () => {
    const { api } = setup('/inbox', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })),
    );
    await screen.findByText(adminStrings.noticeTitles['account.failure_pattern']);
    api.noticesSeen.mockResolvedValueOnce(problem(403, 'forbidden'));
    await click(button(adminStrings.markAllSeen));
    expect(screen.getByRole('alert').textContent).toContain(strings.errors.forbidden);
    expect(screen.getByText(adminStrings.noticeTitles['account.failure_pattern'])).toBeTruthy();
  });

  it('says when there is nothing new', async () => {
    setup('/inbox');
    expect(await screen.findByText(adminStrings.noticesEmpty)).toBeTruthy();
  });

  it('offers a retry when a read fails, and never shows a wrong name', async () => {
    const { api } = setup('/inbox', (fake) => {
      fake.notices.mockResolvedValue(ok({ notices: [RESET], more: false }));
      fake.admins.mockResolvedValueOnce(offline());
    });
    expect(await screen.findByText(strings.errors.offline)).toBeTruthy();
    expect(screen.queryByText(adminStrings.noticeBy(isolate(adminStrings.userAccount)))).toBeNull();
    await click(button(strings.errors.retry));
    expect(await screen.findByText(adminStrings.noticeBy(isolate(PEER_NAME)))).toBeTruthy();
    expect(api.admins).toHaveBeenCalledTimes(2);
  });
});

describe('the bell (design 4.6)', () => {
  const dot = () => screen.queryByText(strings.shell.newNotifications);

  it("tells screen readers about the dot through the link's description, and clears it once seen", async () => {
    const { api } = setup('/inbox', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })),
    );
    const bell = await screen.findByRole('link', {
      name: strings.shell.notifications,
      description: strings.shell.newNotifications,
    });
    // The status region is there, empty, before the change, so the change is announced.
    const status = await within(screen.getByRole('main')).findByRole('status');
    expect(status.textContent).toBe('');
    api.noticesSeen.mockResolvedValueOnce(ok({ seenUpTo: 2 }));
    api.notices.mockResolvedValue(ok({ notices: [], more: false }));
    await click(button(adminStrings.markAllSeen));
    await waitFor(() => expect(status.textContent).toBe(adminStrings.noticesEmpty));
    expect(status.isConnected).toBe(true);
    expect(bell.getAttribute('aria-describedby')).toBeNull();
    expect(dot()).toBeNull();
  });

  it('reads the admins only when a page that names them opens, and once', async () => {
    const { api, history } = setup('/');
    await waitFor(() => expect(api.notices).toHaveBeenCalledOnce());
    expect(api.admins).not.toHaveBeenCalled();
    await act(async () => {
      history.push('/inbox');
    });
    await waitFor(() => expect(api.admins).toHaveBeenCalledOnce());
    await act(async () => {
      history.push('/');
    });
    await act(async () => {
      history.push('/inbox');
    });
    // Opening the inbox again reads the notices again, and still not the admins.
    await waitFor(() => expect(api.notices).toHaveBeenCalledTimes(3));
    expect(api.admins).toHaveBeenCalledOnce();
  });

  it('shows the dot only after a read that found notices', async () => {
    setup('/', (api) => api.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })));
    expect(await screen.findByText(strings.shell.newNotifications)).toBeTruthy();
  });

  it('shows no dot when the read fails or finds nothing', async () => {
    const { api } = setup('/', (fake) => fake.notices.mockResolvedValue(offline()));
    await waitFor(() => expect(api.notices).toHaveBeenCalled());
    expect(dot()).toBeNull();
  });
});

describe('admin account security (design 4.7)', () => {
  const MANAGE_PEER = adminStrings.manageNamed(isolate(PEER_NAME));
  const RESULT = { enrolmentCode: 'ABCDE-FGHJK-MNPQR-STVWX-YZ1234', expiresAt: AT };

  async function openReset(prepare?: (api: ReturnType<typeof fakeApi>) => void) {
    const context = setup('/settings', prepare);
    await click(await screen.findByRole('button', { name: MANAGE_PEER }));
    await click(await screen.findByRole('button', { name: adminStrings.reset }));
    await screen.findByRole('dialog', { name: adminStrings.reset });
    return context;
  }

  it('lists the admins: «أنت» without a button, each other admin with one', async () => {
    setup('/settings');
    expect(await screen.findByText(PEER_NAME)).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    const self = rows.find((row) => row.textContent?.includes(adminStrings.you));
    expect(self && within(self).queryByRole('button')).toBeNull();
    expect(button(MANAGE_PEER)).toBeTruthy();
  });

  it('says a reset needs another admin when there is none', async () => {
    setup('/settings', undefined, MEMBERS.slice(0, 1));
    expect(await screen.findByText(adminStrings.noOtherAdmins)).toBeTruthy();
  });

  it('confirms with what will happen, and «إلغاء» resets nothing', async () => {
    const { api } = await openReset();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(adminStrings.resetSessions(isolate(PEER_NAME)))).toBeTruthy();
    expect(within(dialog).getByText(adminStrings.resetFactors)).toBeTruthy();
    expect(within(dialog).getByText(adminStrings.resetCode)).toBeTruthy();
    expect(within(dialog).getByText(adminStrings.handover)).toBeTruthy();
    await click(within(dialog).getByRole('button', { name: strings.shell.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.peerReset).not.toHaveBeenCalled();
  });

  it('shows the code once, in a sheet only «تم» closes, and forgets it after', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(ok(RESULT));
    await click(button(adminStrings.resetConfirm));
    expect(api.peerReset).toHaveBeenCalledWith(PEER);
    const dialog = screen.getByRole('dialog', { name: adminStrings.resultTitle });
    expect(within(dialog).getByText(RESULT.enrolmentCode)).toBeTruthy();
    expect(
      within(dialog).getByText(adminStrings.validUntil(formatDateTime(new Date(AT)))),
    ).toBeTruthy();
    // No copy, and no way out but «تم»: no close button, Escape does nothing, back is held.
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((node) => node.textContent),
    ).toEqual([adminStrings.done]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: adminStrings.resultTitle })).toBeTruthy();
    // Back is held: a guard entry for the same page is on top.
    expect(window.history.state).toEqual({ 'dar.held': true });
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await click(button(adminStrings.done));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(RESULT.enrolmentCode)).toBeNull();
    expect(window.history.state).not.toEqual({ 'dar.held': true });
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('asks for the password when the server wants it, then resets once more', async () => {
    const { api } = await openReset();
    api.peerReset
      .mockResolvedValueOnce(problem(403, 'reauth_required'))
      .mockResolvedValueOnce(ok(RESULT));
    await click(button(adminStrings.resetConfirm));
    const field = screen.getByLabelText(adminStrings.currentPassword);
    api.reauth.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    fireEvent.change(field, { target: { value: 'a synthetic password' } });
    await click(button(adminStrings.continue));
    expect(screen.getByText(adminStrings.wrongPassword)).toBeTruthy();
    expect((screen.getByLabelText(adminStrings.currentPassword) as HTMLInputElement).value).toBe(
      '',
    );

    api.reauth.mockResolvedValueOnce(ok(USER));
    fireEvent.change(field, { target: { value: 'a synthetic password' } });
    await click(button(adminStrings.continue));
    expect(api.reauth).toHaveBeenLastCalledWith('a synthetic password');
    expect(api.peerReset).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('dialog', { name: adminStrings.resultTitle })).toBeTruthy();
  });

  it('when the account is no longer an active admin, says so and reloads the list', async () => {
    const { api, memberReads } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(404, 'not_found'));
    await click(button(adminStrings.resetConfirm));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.resetGone)).toBeTruthy();
    expect(memberReads).toHaveBeenCalledTimes(2);
  });

  it('closes on a forbidden answer and says why', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(403, 'forbidden'));
    await click(button(adminStrings.resetConfirm));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(strings.errors.forbidden)).toBeTruthy();
  });

  it("focuses the title of the code's sheet, never «تم», and holds it through a back gesture", async () => {
    const { api, memberReads } = await openReset();
    api.peerReset.mockResolvedValueOnce(ok(RESULT));
    await click(button(adminStrings.resetConfirm));
    // The list no longer says that two-step verification is on.
    expect(memberReads).toHaveBeenCalledTimes(2);
    const dialog = screen.getByRole('dialog', { name: adminStrings.resultTitle });
    await waitFor(() => expect(document.activeElement?.textContent).toBe(adminStrings.resultTitle));
    expect(document.activeElement).not.toBe(within(dialog).getByRole('button'));
    await act(async () => {
      window.history.back();
    });
    expect(screen.getByRole('dialog', { name: adminStrings.resultTitle })).toBeTruthy();
    expect(window.history.state).toEqual({ 'dar.held': true });
  });

  it('moves focus to the password when it is asked for', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(403, 'reauth_required'));
    await click(button(adminStrings.resetConfirm));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(adminStrings.currentPassword)),
    );
  });

  it('after the password, a failed reset is retried from the confirmation, without the password', async () => {
    const { api } = await openReset();
    api.peerReset
      .mockResolvedValueOnce(problem(403, 'reauth_required'))
      .mockResolvedValueOnce(offline())
      .mockResolvedValueOnce(ok(RESULT));
    await click(button(adminStrings.resetConfirm));
    api.reauth.mockResolvedValueOnce(ok(USER));
    fireEvent.change(screen.getByLabelText(adminStrings.currentPassword), {
      target: { value: 'a synthetic password' },
    });
    await click(button(adminStrings.continue));
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
    expect(screen.queryByLabelText(adminStrings.currentPassword)).toBeNull();
    await click(button(adminStrings.resetConfirm));
    expect(api.reauth).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: adminStrings.resultTitle })).toBeTruthy();
  });

  it("stays silent on a 401, which the app's session flow handles", async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(401, 'unauthenticated'));
    await click(button(adminStrings.resetConfirm));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the sheet open with the common message on other failures', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(offline());
    await click(button(adminStrings.resetConfirm));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
  });
});

describe('the backups (T0.8c)', () => {
  const FILE = new Blob(['ciphertext']);
  const saved: { href: string; name: string }[] = [];
  const NAME = '2026-12-11T00-00-09Z-0a1b2c3d.tar';

  afterEach(() => {
    vi.restoreAllMocks();
    saved.length = 0;
  });

  async function openDownload() {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ href: this.href, name: this.download });
    });
    const context = setup('/settings');
    await click(await screen.findByRole('button', { name: adminStrings.backupDownload }));
    const dialog = await screen.findByRole('dialog', { name: adminStrings.backupDownload });
    return { ...context, dialog };
  }
  const start = (dialog: HTMLElement) =>
    click(within(dialog).getByRole('button', { name: adminStrings.backupDownload }));

  it('shows when the newest backup was made and its size, without a warning', async () => {
    setup('/settings');
    expect(await screen.findByText(formatDateTime(new Date(AT)))).toBeTruthy();
    expect(screen.getByText(adminStrings.backupSize('1.3'))).toBeTruthy();
    expect(screen.queryByText(adminStrings.backupStale)).toBeNull();
  });

  it('warns when the newest backup is old, and still offers it', async () => {
    setup('/settings', (api) => api.latestBackup.mockResolvedValue(ok({ ...BACKUP, stale: true })));
    expect(await screen.findByText(adminStrings.backupStale)).toBeTruthy();
    expect(button(adminStrings.backupDownload)).toBeTruthy();
  });

  it('warns when there is none, and offers nothing', async () => {
    setup('/settings', (api) =>
      api.latestBackup.mockResolvedValue(ok({ latest: null, stale: true })),
    );
    expect(await screen.findByText(adminStrings.backupNone)).toBeTruthy();
    expect(screen.getByText(adminStrings.backupStale)).toBeTruthy();
    expect(screen.queryByRole('button', { name: adminStrings.backupDownload })).toBeNull();
  });

  it('offers a retry when the read fails', async () => {
    setup('/settings', (api) => api.latestBackup.mockResolvedValueOnce(offline()));
    await click(await screen.findByRole('button', { name: strings.errors.retry }));
    expect(await screen.findByText(formatDateTime(new Date(AT)))).toBeTruthy();
  });

  it('downloads nothing before the confirmation', async () => {
    const { api, dialog } = await openDownload();
    expect(within(dialog).getByText(adminStrings.backupNotified)).toBeTruthy();
    await click(within(dialog).getByRole('button', { name: strings.shell.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.downloadBackup).not.toHaveBeenCalled();
  });

  it('asks for the password, then saves the file under its own name, and again on request', async () => {
    const { api, dialog } = await openDownload();
    api.downloadBackup
      .mockResolvedValueOnce(problem(403, 'reauth_required'))
      .mockResolvedValueOnce(ok(FILE));
    await start(dialog);
    expect(saved).toEqual([]);
    api.reauth.mockResolvedValueOnce(ok(USER));
    fireEvent.change(screen.getByLabelText(adminStrings.currentPassword), {
      target: { value: 'a synthetic password' },
    });
    await click(button(adminStrings.continue));
    expect(api.downloadBackup).toHaveBeenLastCalledWith(
      BACKUP.latest?.key,
      expect.any(AbortSignal),
    );
    expect(within(dialog).getByRole('status').textContent).toBe(adminStrings.backupReady);
    expect(document.activeElement).toBe(button(adminStrings.backupSave));
    expect(saved).toEqual([{ href: 'blob:synthetic', name: NAME }]);
    await click(button(adminStrings.backupSave));
    expect(saved).toHaveLength(2);
    expect(api.downloadBackup).toHaveBeenCalledTimes(2);
    await click(button(adminStrings.done));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stops the transfer when cancelled while it runs', async () => {
    const { api, dialog } = await openDownload();
    let signal: AbortSignal | undefined;
    api.downloadBackup.mockImplementationOnce(
      (_key, cancel) =>
        new Promise((resolve) => {
          signal = cancel;
          cancel?.addEventListener('abort', () => resolve(offline()));
        }),
    );
    await start(dialog);
    expect(signal?.aborted).toBe(false);
    await click(within(dialog).getByRole('button', { name: strings.shell.cancel }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(saved).toEqual([]);
  });

  it('keeps the sheet open, and saves nothing, when the transfer breaks off', async () => {
    const { api, dialog } = await openDownload();
    api.downloadBackup.mockResolvedValueOnce(offline());
    await start(dialog);
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('says so and reads again when the file is gone', async () => {
    const { api, dialog } = await openDownload();
    api.downloadBackup.mockResolvedValueOnce(problem(404, 'not_found'));
    await start(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.backupGone)).toBeTruthy();
    expect(api.latestBackup).toHaveBeenCalledTimes(2);
  });
});
