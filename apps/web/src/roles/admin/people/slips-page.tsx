// The slip just made, and the printed sheets (T1.3a, screens 21 and 50). Printing takes every slip not yet
// printed; once none is left it prints all of this visit's again, for a sheet that came out badly. The
// browser does not say whether a print was cancelled, so the slips stay here until the admin leaves.
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { PageTitle } from '../../../features/shell/page-title.tsx';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { Printer } from '../../../ui/icons.ts';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import type { Slip } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { CodeDigits } from './parts.tsx';
import type { Relative } from './people-api.ts';
import { peopleStrings } from './strings.ts';

export function SlipsPage({
  slips,
  onPrinted,
  onAdd,
  onAddChild,
  onDone,
}: {
  readonly slips: readonly Slip[];
  readonly onPrinted: (personIds: readonly string[]) => void;
  readonly onAdd: () => void;
  readonly onAddChild: (parent: Relative) => void;
  /** Back to the admins, from the slip of one. */
  readonly onDone: () => void;
}) {
  const waiting = slips.filter((slip) => !slip.printed);
  const sheets = waiting.length > 0 ? waiting : slips;
  useEffect(() => {
    // Only this event marks them: a browser that never sends it keeps asking before leaving.
    const done = (): void => onPrinted(sheets.map((slip) => slip.personId));
    window.addEventListener('afterprint', done);
    return () => window.removeEventListener('afterprint', done);
  }, [sheets, onPrinted]);
  const last = slips.at(-1);
  if (last === undefined) return null;
  return (
    <>
      <PageTitle key={last.personId}>
        {peopleStrings.slipOf} <bdi>{last.fullName}</bdi>
      </PageTitle>
      <InlineAlert tone="info">
        {last.enrolmentCode === null ? peopleStrings.shownOnce : peopleStrings.shownOnceByHand}
      </InlineAlert>
      <div className="rounded-card border border-dashed border-line-strong bg-surface-raised px-4 py-3">
        <p className="font-semibold">{strings.appName}</p>
        <p>
          <bdi className="wrap-anywhere">{last.fullName}</bdi>
        </p>
        <Credentials slip={last} />
      </div>
      <Button block onClick={() => window.print()}>
        <span className="inline-flex items-center gap-2">
          <Icon icon={Printer} size={20} />
          {peopleStrings.print}
        </span>
      </Button>
      {last.parent ? (
        <Button
          block
          variant="secondary"
          onClick={() => onAddChild({ personId: last.personId, fullName: last.fullName })}
        >
          {peopleStrings.addChild}
        </Button>
      ) : null}
      {last.enrolmentCode === null ? (
        <Button block variant="secondary" onClick={onAdd}>
          {peopleStrings.add}
        </Button>
      ) : (
        <Button block variant="secondary" onClick={onDone}>
          {adminStrings.done}
        </Button>
      )}
      <div role="status" className="text-sm text-ink-muted">
        {slips.length > 1 ? <p>{peopleStrings.slipsOfVisit(slips.length)}</p> : null}
        {waiting.length > 0 ? <p>{peopleStrings.unprinted(waiting.length)}</p> : null}
      </div>
      <PrintSheets slips={sheets} />
    </>
  );
}

/** On screen the link comes last; on paper first, in the order a parent uses them (screens 21 and 50). */
function Credentials({
  slip,
  linkFirst = false,
}: {
  readonly slip: Slip;
  readonly linkFirst?: boolean;
}) {
  const link = (
    <div>
      <dt className="text-sm text-ink-muted">{peopleStrings.link}</dt>
      <dd>
        <bdi dir="ltr">{window.location.origin}</bdi>
      </dd>
    </div>
  );
  return (
    <dl className="mt-2 border-t border-line pt-2">
      {linkFirst ? link : null}
      <div>
        <dt className="text-sm text-ink-muted">{strings.login.code}</dt>
        <dd className="text-2xl font-semibold">
          <bdi dir="ltr">
            <CodeDigits code={slip.loginCode} />
          </bdi>
        </dd>
      </div>
      <div>
        <dt className="text-sm text-ink-muted">{peopleStrings.temporaryPassword}</dt>
        <dd className="font-mono text-xl font-semibold">
          <bdi dir="ltr">{slip.temporaryPassword}</bdi>
        </dd>
      </div>
      {slip.enrolmentCode === null ? null : (
        <div>
          <dt className="text-sm text-ink-muted">{peopleStrings.setupCode}</dt>
          <dd className="font-mono text-[0.9375rem] font-semibold whitespace-nowrap">
            <bdi dir="ltr">{slip.enrolmentCode}</bdi>
          </dd>
        </div>
      )}
      {linkFirst ? null : link}
    </dl>
  );
}

/** Beside the app in the document, so that print shows these alone (tokens.css). */
function PrintSheets({ slips }: { readonly slips: readonly Slip[] }) {
  useEffect(() => {
    document.body.dataset['print'] = 'sheets';
    return () => {
      delete document.body.dataset['print'];
    };
  }, []);
  return createPortal(
    <div data-print-sheets="" className="hidden print:block">
      {slips.map((slip) => (
        <section
          key={slip.personId}
          className="break-inside-avoid border-b border-dashed border-line-strong py-6"
        >
          <p className="text-xl font-semibold">{strings.appName}</p>
          <p>{peopleStrings.sheetTitle}</p>
          <p className="mt-2 text-sm">{peopleStrings.name}</p>
          <p className="font-semibold">
            <bdi className="wrap-anywhere">{slip.fullName}</bdi>
          </p>
          <Credentials slip={slip} linkFirst />
          <p className="mt-2 border-t border-line pt-2">{peopleStrings.steps.title}</p>
          <ol className="list-decimal ps-5">
            {peopleStrings.steps.list.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-2 text-sm">{peopleStrings.sheetEnd}</p>
        </section>
      ))}
    </div>,
    document.body,
  );
}
