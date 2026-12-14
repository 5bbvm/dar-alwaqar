// The recovery codes, shown once (T0.7b design 4.4). The session already exists, but the app is told
// only on «متابعة», so no redirect or update reload can take this screen away (finding 4). The
// codes live in this component's state only: never stored, logged or put in the address; the
// download is a file made in the page, whose object URL is released right after.
import { useEffect, useId, useRef, useState } from 'react';
import { formatDate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { Copy, Download, Printer } from '../../../ui/icons.ts';
import { spelled } from './codes.ts';
import { StepFrame } from './step-frame.tsx';

export const CODES_FILE_NAME = 'dar-alwaqar-recovery-codes.txt';

/** The text file's content: a title, the date, the numbered codes; no name or login code. */
export function codesFile(codes: readonly string[], now: Date): string {
  const lines = [
    strings.mfa.codesFileTitle,
    formatDate(now),
    '',
    ...codes.map((code, index) => `${index + 1}. ${code}`),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export function RecoveryCodes({
  codes,
  onContinue,
  now = () => new Date(),
}: {
  readonly codes: readonly string[];
  readonly onContinue: () => void;
  readonly now?: () => Date;
}) {
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const checkboxId = useId();

  // Leaving before the box is ticked asks the browser's own confirmation.
  useEffect(() => {
    if (saved) return;
    const guard = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      // Older engines ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [saved]);
  const listRef = useRef<HTMLOListElement>(null);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setNote(strings.mfa.codesCopied);
    } catch {
      // Clipboard refused: select the codes so they can be copied by hand (as the key, 4.3).
      const list = listRef.current;
      if (list !== null) window.getSelection()?.selectAllChildren(list);
      setNote(strings.mfa.copyCodesFailed);
    }
  };

  const download = (): void => {
    const url = URL.createObjectURL(
      new Blob([codesFile(codes, now())], { type: 'text/plain;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = CODES_FILE_NAME;
    link.click();
    // Released after the click has started the download (Safari cancels it when released at once).
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <StepFrame title={strings.mfa.codesTitle} intro={strings.mfa.codesLead}>
      <p className="print:hidden">{strings.mfa.codesBody}</p>
      <ol ref={listRef} className="grid gap-2 lg:grid-cols-2">
        {codes.map((code, index) => (
          <li
            key={code}
            className="flex items-center gap-3 rounded-card border border-line bg-surface-raised px-3 py-2"
          >
            <span aria-hidden="true" className="min-w-5 text-center text-sm text-ink-muted">
              {index + 1}
            </span>
            <span
              dir="ltr"
              aria-hidden="true"
              className="font-mono text-[0.8125rem] whitespace-nowrap"
            >
              {code}
            </span>
            <span className="sr-only">{spelled(code)}</span>
          </li>
        ))}
      </ol>
      <div className="flex gap-2 print:hidden">
        <Button variant="secondary" className="flex-1 px-2" onClick={() => void copy()}>
          <span className="inline-flex items-center gap-1">
            <Icon icon={Copy} size={18} />
            {strings.mfa.copyCodes}
          </span>
        </Button>
        <Button variant="secondary" className="flex-1 px-2" onClick={download}>
          <span className="inline-flex items-center gap-1">
            <Icon icon={Download} size={18} />
            {strings.mfa.downloadCodes}
          </span>
        </Button>
        <Button variant="secondary" className="flex-1 px-2" onClick={() => window.print()}>
          <span className="inline-flex items-center gap-1">
            <Icon icon={Printer} size={18} />
            {strings.mfa.printCodes}
          </span>
        </Button>
      </div>
      <p role="status" className="text-sm text-primary empty:hidden print:hidden">
        {note}
      </p>
      {/* The whole row is the label, so the target is at least 44 px high (D-063). */}
      <label htmlFor={checkboxId} className="flex min-h-11 items-center gap-3 print:hidden">
        <input
          id={checkboxId}
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="size-5 shrink-0 accent-primary"
        />
        {strings.mfa.savedCodes}
      </label>
      <Button block disabled={!saved} onClick={onContinue} className="print:hidden">
        {strings.mfa.continue}
      </Button>
    </StepFrame>
  );
}
