import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminList,
  CurrentUser,
  LatestBackup,
  SecurityNotice,
} from '../../platform/api/client.ts';
import { formatDateTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { fakeApi, offline, ok, problem } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import AdminLayout from './layout.tsx';
import { personName } from './names.ts';
import { describeNotice } from './notices.tsx';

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
    key: 'exports/v1/2026-12-11T00-00-09Z-0a1b2c3d.age',
    takenAt: AT,
    sizeBytes: 1_250_000,
  },
  stale: false,
};
const RESET = notice(1, { action: 'mfa.reset_by_peer', actorId: PEER, subjectId: OTHER });
const FAILURES = notice(2, {
  action: 'account.failure_pattern',
  details: { windowFailures: 7, windowStartedAt: AT },
});

function setup(path: string, prepare?: (api: ReturnType<typeof fakeApi>) => void) {
  const api = fakeApi();
  api.admins.mockResolvedValue(ok(ADMINS));
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  api.latestBackup.mockResolvedValue(ok(BACKUP));
  prepare?.(api);
  const history = createMemoryHistory(path);
  render(
    <RouterProvider history={history}>
      <AdminLayout
        user={USER}
        api={api}
        onSignOut={() => new Promise(() => undefined)}
        onSwitchRole={() => new Promise(() => undefined)}
        onLoaded={() => undefined}
        onChunkFailure={() => false}
        install={fakeInstall()}
      />
    </RouterProvider>,
  );
  return { api, history };
}
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const button = (name: string) => screen.getByRole('button', { name });

describe('names (design 4.6)', () => {
  it('names the caller, the admins, anyone else and the system', () => {
    expect(personName(SELF, SELF, ADMINS.admins)).toBe(strings.admin.you);
    expect(personName(PEER, SELF, ADMINS.admins)).toBe(PEER_NAME);
    expect(personName(OTHER, SELF, ADMINS.admins)).toBe(strings.admin.userAccount);
    expect(personName(null, SELF, ADMINS.admins)).toBe(strings.admin.system);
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
      strings.admin.noticeTitles['account.failure_pattern'],
      strings.admin.failures(5),
    ],
    [
      notice(1, {
        action: 'mfa.failure_pattern',
        details: { factor: 'code', windowFailures: 9, windowStartedAt: AT },
      }),
      strings.admin.noticeTitles['mfa.failure_pattern'],
      `${strings.admin.failures(9)} · ${strings.admin.failuresFactor.code}`,
    ],
    [notice(1, { action: 'mfa.login_totp' }), strings.admin.noticeTitles['mfa.login_totp'], null],
    [
      notice(1, { action: 'mfa.enrolled', details: { passkeys: 1, totp: true } }),
      strings.admin.noticeTitles['mfa.enrolled'],
      null,
    ],
    [
      notice(1, { action: 'mfa.recovery_used', details: { kind: 'recovery', remaining: 8 } }),
      strings.admin.noticeTitles['mfa.recovery_used'],
      strings.admin.codesRemaining(8),
    ],
    [
      notice(1, { action: 'mfa.recovery_used', details: { kind: 'enrolment', remaining: 0 } }),
      strings.admin.enrolmentCodeUsed,
      null,
    ],
    [
      RESET,
      strings.admin.noticeTitles['mfa.reset_by_peer'],
      strings.admin.noticeBy(isolate(PEER_NAME)),
    ],
    [
      notice(1, { action: 'mfa.break_glass', details: { origin: 'maintenance' } }),
      strings.admin.noticeTitles['mfa.break_glass'],
      null,
    ],
    [
      notice(1, {
        action: 'backup.downloaded',
        details: { takenAt: AT, bytes: 5, sha256: 'ab'.repeat(32) },
      }),
      strings.admin.noticeTitles['backup.downloaded'],
      null,
    ],
    [
      notice(1, { action: 'mfa.enrolled', details: null }),
      strings.admin.unreadableTitle,
      strings.admin.unreadableDetail,
    ],
    [
      notice(1, {
        action: 'service.errors',
        details: { errors: 14, appErrors: 3, windowMinutes: 60 },
      }),
      strings.admin.noticeTitles['service.errors'],
      strings.admin.serverErrors(14, 3),
    ],
    [
      notice(1, {
        action: 'service.errors',
        details: { errors: 10, appErrors: 0, windowMinutes: 60 },
      }),
      strings.admin.noticeTitles['service.errors'],
      strings.admin.serverErrors(10, 0),
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'backup_missing' } }),
      strings.admin.alertTitles.backup_missing,
      strings.admin.alertDetails.backup_missing,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'audit_digest' } }),
      strings.admin.alertTitles.audit_digest,
      strings.admin.alertDetails.audit_digest,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'erasure_ledger' } }),
      strings.admin.alertTitles.erasure_ledger,
      strings.admin.alertDetails.erasure_ledger,
    ],
    [
      notice(1, { action: 'service.alert', details: { kind: 'alerting' } }),
      strings.admin.alertTitles.alerting,
      strings.admin.alertDetails.alerting,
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
    expect(within(first).getByText(strings.admin.noticeTitles['mfa.reset_by_peer'])).toBeTruthy();
    expect(
      within(first).getByText(strings.admin.noticeAccount(isolate(strings.admin.userAccount))),
    ).toBeTruthy();
    expect(within(first).getByText(strings.admin.noticeBy(isolate(PEER_NAME)))).toBeTruthy();
    expect(within(first).getByText(formatDateTime(new Date(AT)))).toBeTruthy();
    expect(
      within(second).getByText(strings.admin.noticeAccount(isolate(strings.admin.you))),
    ).toBeTruthy();
    expect(screen.queryByText(strings.admin.noticesMore)).toBeNull();
  });

  it('shows a system notice without an account line (D-109)', async () => {
    const SYSTEM = notice(3, { action: 'service.alert', details: { kind: 'backup_missing' } });
    setup('/inbox', (api) =>
      api.notices.mockResolvedValue(ok({ notices: [SYSTEM, RESET], more: false })),
    );
    const [system, reset] = await screen.findAllByRole('listitem');
    expect(
      within(system as HTMLElement).getByText(strings.admin.alertTitles.backup_missing),
    ).toBeTruthy();
    expect(system?.textContent).not.toContain(strings.admin.noticeAccount('').trim().slice(0, 4));
    expect(reset?.textContent).toContain(strings.admin.noticeAccount('').trim().slice(0, 4));
  });

  it('reads the notices again on each opening, and marks nothing by opening', async () => {
    const { api } = setup('/', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })),
    );
    await waitFor(() => expect(api.notices).toHaveBeenCalledOnce());
    await click(screen.getByRole('link', { name: strings.shell.notifications }));
    await screen.findByText(strings.admin.noticeTitles['account.failure_pattern']);
    expect(api.notices).toHaveBeenCalledTimes(2);
    expect(api.noticesSeen).not.toHaveBeenCalled();
  });

  it('marks only what was shown, then shows the next page with «توجد تنبيهات أخرى»', async () => {
    const { api } = setup('/inbox', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [RESET], more: true })),
    );
    expect(await screen.findByText(strings.admin.noticesMore)).toBeTruthy();
    api.noticesSeen.mockResolvedValueOnce(ok({ seenUpTo: 1 }));
    api.notices.mockResolvedValue(ok({ notices: [], more: false }));
    await click(button(strings.admin.markAllSeen));
    expect(api.noticesSeen).toHaveBeenCalledWith(1);
    expect(await screen.findByText(strings.admin.noticesEmpty)).toBeTruthy();
  });

  it('keeps the list when marking fails, and says why', async () => {
    const { api } = setup('/inbox', (fake) =>
      fake.notices.mockResolvedValue(ok({ notices: [FAILURES], more: false })),
    );
    await screen.findByText(strings.admin.noticeTitles['account.failure_pattern']);
    api.noticesSeen.mockResolvedValueOnce(problem(403, 'forbidden'));
    await click(button(strings.admin.markAllSeen));
    expect(screen.getByRole('alert').textContent).toContain(strings.errors.forbidden);
    expect(screen.getByText(strings.admin.noticeTitles['account.failure_pattern'])).toBeTruthy();
  });

  it('says when there is nothing new', async () => {
    setup('/inbox');
    expect(await screen.findByText(strings.admin.noticesEmpty)).toBeTruthy();
  });

  it('offers a retry when a read fails, and never shows a wrong name', async () => {
    const { api } = setup('/inbox', (fake) => {
      fake.notices.mockResolvedValue(ok({ notices: [RESET], more: false }));
      fake.admins.mockResolvedValueOnce(offline());
    });
    expect(await screen.findByText(strings.errors.offline)).toBeTruthy();
    expect(
      screen.queryByText(strings.admin.noticeBy(isolate(strings.admin.userAccount))),
    ).toBeNull();
    await click(button(strings.errors.retry));
    expect(await screen.findByText(strings.admin.noticeBy(isolate(PEER_NAME)))).toBeTruthy();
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
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('');
    api.noticesSeen.mockResolvedValueOnce(ok({ seenUpTo: 2 }));
    api.notices.mockResolvedValue(ok({ notices: [], more: false }));
    await click(button(strings.admin.markAllSeen));
    await waitFor(() => expect(status.textContent).toBe(strings.admin.noticesEmpty));
    expect(status.isConnected).toBe(true);
    expect(bell.getAttribute('aria-describedby')).toBeNull();
    expect(dot()).toBeNull();
  });

  it('reads the admins only when a page that names them opens, and once', async () => {
    const { api, history } = setup('/');
    await waitFor(() => expect(api.notices).toHaveBeenCalledOnce());
    expect(api.admins).not.toHaveBeenCalled();
    await act(async () => {
      history.push('/settings');
    });
    await waitFor(() => expect(api.admins).toHaveBeenCalledOnce());
    await act(async () => {
      history.push('/inbox');
    });
    // Opening the inbox reads the notices again, and still not the admins.
    await waitFor(() => expect(api.notices).toHaveBeenCalledTimes(2));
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
  const RESULT = { enrolmentCode: 'ABCDE-FGHJK-MNPQR-STVWX-YZ1234', expiresAt: AT };

  async function openReset(prepare?: (api: ReturnType<typeof fakeApi>) => void) {
    const context = setup('/settings', prepare);
    await click(await screen.findByRole('button', { name: strings.admin.reset }));
    await screen.findByRole('dialog');
    return context;
  }

  it('lists the admins: «أنت» without a button, each other admin with a reset', async () => {
    setup('/settings');
    expect(await screen.findByText(PEER_NAME)).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    const self = rows.find((row) => row.textContent?.includes(strings.admin.you));
    expect(self && within(self).queryByRole('button')).toBeNull();
    expect(screen.getAllByRole('button', { name: strings.admin.reset })).toHaveLength(1);
  });

  it('says a reset needs another admin when there is none', async () => {
    setup('/settings', (api) =>
      api.admins.mockResolvedValue(ok({ admins: [{ personId: SELF, fullName: 'x', self: true }] })),
    );
    expect(await screen.findByText(strings.admin.noOtherAdmins)).toBeTruthy();
  });

  it('confirms with what will happen, and «إلغاء» resets nothing', async () => {
    const { api } = await openReset();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(strings.admin.resetSessions(isolate(PEER_NAME)))).toBeTruthy();
    expect(within(dialog).getByText(strings.admin.resetFactors)).toBeTruthy();
    expect(within(dialog).getByText(strings.admin.resetCode)).toBeTruthy();
    expect(within(dialog).getByText(strings.admin.handover)).toBeTruthy();
    await click(within(dialog).getByRole('button', { name: strings.shell.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.peerReset).not.toHaveBeenCalled();
  });

  it('shows the code once, in a sheet only «تم» closes, and forgets it after', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(ok(RESULT));
    await click(button(strings.admin.resetConfirm));
    expect(api.peerReset).toHaveBeenCalledWith(PEER);
    const dialog = screen.getByRole('dialog', { name: strings.admin.resultTitle });
    expect(within(dialog).getByText(RESULT.enrolmentCode)).toBeTruthy();
    expect(
      within(dialog).getByText(strings.admin.validUntil(formatDateTime(new Date(AT)))),
    ).toBeTruthy();
    // No copy, and no way out but «تم»: no close button, Escape does nothing, back is held.
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((node) => node.textContent),
    ).toEqual([strings.admin.done]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: strings.admin.resultTitle })).toBeTruthy();
    // Back is held: a guard entry for the same page is on top.
    expect(window.history.state).toEqual({ 'dar.held': true });
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await click(button(strings.admin.done));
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
    await click(button(strings.admin.resetConfirm));
    const field = screen.getByLabelText(strings.admin.currentPassword);
    api.reauth.mockResolvedValueOnce(problem(401, 'invalid_credentials'));
    fireEvent.change(field, { target: { value: 'a synthetic password' } });
    await click(button(strings.admin.continue));
    expect(screen.getByText(strings.admin.wrongPassword)).toBeTruthy();
    expect((screen.getByLabelText(strings.admin.currentPassword) as HTMLInputElement).value).toBe(
      '',
    );

    api.reauth.mockResolvedValueOnce(ok(USER));
    fireEvent.change(field, { target: { value: 'a synthetic password' } });
    await click(button(strings.admin.continue));
    expect(api.reauth).toHaveBeenLastCalledWith('a synthetic password');
    expect(api.peerReset).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('dialog', { name: strings.admin.resultTitle })).toBeTruthy();
  });

  it('when the account is no longer an active admin, says so and reloads the list', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(404, 'not_found'));
    await click(button(strings.admin.resetConfirm));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(strings.admin.resetGone)).toBeTruthy();
    expect(api.admins).toHaveBeenCalledTimes(2);
  });

  it('closes on a forbidden answer and says why', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(403, 'forbidden'));
    await click(button(strings.admin.resetConfirm));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(strings.errors.forbidden)).toBeTruthy();
  });

  it("focuses the title of the code's sheet, never «تم», and holds it through a back gesture", async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(ok(RESULT));
    await click(button(strings.admin.resetConfirm));
    const dialog = screen.getByRole('dialog', { name: strings.admin.resultTitle });
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(strings.admin.resultTitle),
    );
    expect(document.activeElement).not.toBe(within(dialog).getByRole('button'));
    await act(async () => {
      window.history.back();
    });
    expect(screen.getByRole('dialog', { name: strings.admin.resultTitle })).toBeTruthy();
    expect(window.history.state).toEqual({ 'dar.held': true });
  });

  it('moves focus to the password when it is asked for', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(403, 'reauth_required'));
    await click(button(strings.admin.resetConfirm));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(strings.admin.currentPassword)),
    );
  });

  it('after the password, a failed reset is retried from the confirmation, without the password', async () => {
    const { api } = await openReset();
    api.peerReset
      .mockResolvedValueOnce(problem(403, 'reauth_required'))
      .mockResolvedValueOnce(offline())
      .mockResolvedValueOnce(ok(RESULT));
    await click(button(strings.admin.resetConfirm));
    api.reauth.mockResolvedValueOnce(ok(USER));
    fireEvent.change(screen.getByLabelText(strings.admin.currentPassword), {
      target: { value: 'a synthetic password' },
    });
    await click(button(strings.admin.continue));
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
    expect(screen.queryByLabelText(strings.admin.currentPassword)).toBeNull();
    await click(button(strings.admin.resetConfirm));
    expect(api.reauth).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: strings.admin.resultTitle })).toBeTruthy();
  });

  it("stays silent on a 401, which the app's session flow handles", async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(problem(401, 'unauthenticated'));
    await click(button(strings.admin.resetConfirm));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the sheet open with the common message on other failures', async () => {
    const { api } = await openReset();
    api.peerReset.mockResolvedValueOnce(offline());
    await click(button(strings.admin.resetConfirm));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
  });
});

describe('the backups (T0.8c)', () => {
  const FILE = new Blob(['ciphertext']);
  const saved: { href: string; name: string }[] = [];
  const NAME = '2026-12-11T00-00-09Z-0a1b2c3d.age';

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
    await click(await screen.findByRole('button', { name: strings.admin.backupDownload }));
    const dialog = await screen.findByRole('dialog', { name: strings.admin.backupDownload });
    return { ...context, dialog };
  }
  const start = (dialog: HTMLElement) =>
    click(within(dialog).getByRole('button', { name: strings.admin.backupDownload }));

  it('shows when the newest backup was made and its size, without a warning', async () => {
    setup('/settings');
    expect(await screen.findByText(formatDateTime(new Date(AT)))).toBeTruthy();
    expect(screen.getByText(strings.admin.backupSize('1.3'))).toBeTruthy();
    expect(screen.queryByText(strings.admin.backupStale)).toBeNull();
  });

  it('warns when the newest backup is old, and still offers it', async () => {
    setup('/settings', (api) => api.latestBackup.mockResolvedValue(ok({ ...BACKUP, stale: true })));
    expect(await screen.findByText(strings.admin.backupStale)).toBeTruthy();
    expect(button(strings.admin.backupDownload)).toBeTruthy();
  });

  it('warns when there is none, and offers nothing', async () => {
    setup('/settings', (api) =>
      api.latestBackup.mockResolvedValue(ok({ latest: null, stale: true })),
    );
    expect(await screen.findByText(strings.admin.backupNone)).toBeTruthy();
    expect(screen.getByText(strings.admin.backupStale)).toBeTruthy();
    expect(screen.queryByRole('button', { name: strings.admin.backupDownload })).toBeNull();
  });

  it('offers a retry when the read fails', async () => {
    setup('/settings', (api) => api.latestBackup.mockResolvedValueOnce(offline()));
    await click(await screen.findByRole('button', { name: strings.errors.retry }));
    expect(await screen.findByText(formatDateTime(new Date(AT)))).toBeTruthy();
  });

  it('downloads nothing before the confirmation', async () => {
    const { api, dialog } = await openDownload();
    expect(within(dialog).getByText(strings.admin.backupNotified)).toBeTruthy();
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
    fireEvent.change(screen.getByLabelText(strings.admin.currentPassword), {
      target: { value: 'a synthetic password' },
    });
    await click(button(strings.admin.continue));
    expect(api.downloadBackup).toHaveBeenLastCalledWith(
      BACKUP.latest?.key,
      expect.any(AbortSignal),
    );
    expect(screen.getByRole('status').textContent).toBe(strings.admin.backupReady);
    expect(document.activeElement).toBe(button(strings.admin.backupSave));
    expect(saved).toEqual([{ href: 'blob:synthetic', name: NAME }]);
    await click(button(strings.admin.backupSave));
    expect(saved).toHaveLength(2);
    expect(api.downloadBackup).toHaveBeenCalledTimes(2);
    await click(button(strings.admin.done));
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
    expect(screen.getByText(strings.admin.backupGone)).toBeTruthy();
    expect(api.latestBackup).toHaveBeenCalledTimes(2);
  });
});
