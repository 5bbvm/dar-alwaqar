// «المركز» on the settings page (T1.1, screen 32): the phone and the group link parents see. Both may be empty.
// Every save is a notice to every admin, and never overwrites what another admin saved meanwhile (D-120).
import { type FormEvent, useRef, useState } from 'react';
import { failureMessage, MessageAlert } from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { Api, ApiResult, Schemas } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useToast } from '../../ui/toast.tsx';
import { checkLink, checkPhone } from './contact.ts';
import { useRead } from './queries.tsx';
import { adminStrings } from './strings.ts';

type Settings = Schemas['CenterSettings'];
type Requests = Pick<Api, 'request'>;

const readSettings = (api: Requests): Promise<ApiResult<Settings>> =>
  api.request<Settings>((client, init) => client.GET('/api/admin/settings', init));

const isStale = (result: ApiResult<unknown>): boolean =>
  !result.ok && result.failure.kind === 'problem' && result.failure.code === 'stale_version';

const putSettings = (api: Requests, body: Settings): Promise<ApiResult<Settings>> =>
  api.request<Settings>((client, init) => client.PUT('/api/admin/settings', { ...init, body }));

const sameValues = (one: Settings, other: Settings): boolean =>
  one.contactPhone === other.contactPhone && one.groupLink === other.groupLink;

/** `unanswered` are the tries whose answers never came: one may have been saved, and is no conflict. */
async function saveSettings(
  api: Requests,
  body: Settings,
  unanswered: readonly Settings[],
): Promise<ApiResult<Settings>> {
  const result = await putSettings(api, body);
  if (!isStale(result)) return result;
  const now = await readSettings(api);
  if (!now.ok) return now;
  if (sameValues(now.data, body)) return now;
  return unanswered.some((earlier) => sameValues(now.data, earlier))
    ? putSettings(api, { ...body, version: now.data.version })
    : result;
}

export function CenterSettings({ api }: { readonly api: Requests }) {
  const { state, reload } = useRead<Settings>('center-settings', () => readSettings(api));
  const titleRef = useRef<HTMLHeadingElement>(null);
  const showCurrent = async (): Promise<void> => {
    // The button goes with the form it belongs to; the focus stays with the section.
    titleRef.current?.focus();
    await reload();
  };
  return (
    <section aria-labelledby="center-settings" className="flex flex-col gap-3">
      <h2
        id="center-settings"
        ref={titleRef}
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        {adminStrings.center}
      </h2>
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <div className="flex flex-col items-start gap-3">
          <MessageAlert message={state.message} />
          <Button variant="secondary" onClick={() => void reload()}>
            {strings.errors.retry}
          </Button>
        </div>
      ) : null}
      {state.status === 'ready' ? (
        <SettingsForm
          // What another admin saved replaces what was typed here.
          key={state.data.version}
          api={api}
          read={state.data}
          onShowCurrent={() => void showCurrent()}
        />
      ) : null}
    </section>
  );
}

function SettingsForm({
  api,
  read,
  onShowCurrent,
}: {
  readonly api: Requests;
  readonly read: Settings;
  readonly onShowCurrent: () => void;
}) {
  const toast = useToast();
  const [version, setVersion] = useState(read.version);
  const [phone, setPhone] = useState(read.contactPhone ?? '');
  const [link, setLink] = useState(read.groupLink ?? '');
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [linkError, setLinkError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const unanswered = useRef<readonly Settings[]>([]);

  const save = async (): Promise<void> => {
    const contactPhone = checkPhone(phone);
    const groupLink = checkLink(link);
    setPhoneError(contactPhone === undefined ? adminStrings.phoneInvalid : undefined);
    setLinkError(groupLink === undefined ? adminStrings.linkInvalid : undefined);
    setMessage(null);
    if (contactPhone === undefined) return phoneRef.current?.focus();
    if (groupLink === undefined) return linkRef.current?.focus();
    setBusy(true);
    const body = { contactPhone, groupLink, version };
    const result = await saveSettings(api, body, unanswered.current);
    setBusy(false);
    if (result.ok) unanswered.current = [];
    else if (result.failure.kind === 'network') unanswered.current = [...unanswered.current, body];
    if (result.ok) {
      // As stored, which is what parents will see.
      setPhone(result.data.contactPhone ?? '');
      setLink(result.data.groupLink ?? '');
      setVersion(result.data.version);
      toast(adminStrings.saved);
    } else if (isStale(result)) setStale(true);
    else setMessage(failureMessage(result.failure));
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!busy && !stale) void save();
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <TextField
        label={adminStrings.settingsFields.contactPhone}
        help={adminStrings.phoneHelp}
        error={phoneError}
        inputRef={phoneRef}
        type="tel"
        dir="ltr"
        inputClassName="text-end"
        autoComplete="off"
        value={phone}
        readOnly={busy || stale}
        onChange={(event) => {
          setPhone(event.target.value);
          setPhoneError(undefined);
        }}
      />
      <TextField
        label={adminStrings.centerLink}
        error={linkError}
        inputRef={linkRef}
        type="url"
        dir="ltr"
        inputClassName="text-end"
        autoComplete="off"
        value={link}
        readOnly={busy || stale}
        onChange={(event) => {
          setLink(event.target.value);
          setLinkError(undefined);
        }}
      />
      {message === null ? null : <MessageAlert message={message} />}
      {stale ? <InlineAlert tone="error">{adminStrings.stale}</InlineAlert> : null}
      {/* One button in one place, so a conflict never takes the focus away. */}
      <Button
        block
        type={stale ? 'button' : 'submit'}
        busy={busy}
        busyLabel={adminStrings.save}
        onClick={stale ? onShowCurrent : undefined}
      >
        {stale ? adminStrings.showCurrent : adminStrings.save}
      </Button>
    </form>
  );
}
