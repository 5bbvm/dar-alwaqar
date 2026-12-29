// An admin's setup code, once (T0.7b design 4.7, T1.3c): no copy, download or print; «تم» is the only way out.
// The slip guard shows it above every page and holds Back meanwhile, so nothing can close it unread.
import { formatDateTime } from '../../platform/i18n/format.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import type { SetupCode } from './slips.ts';
import { adminStrings } from './strings.ts';

export default function SetupCodeSheet({
  code,
  onDone,
}: {
  readonly code: SetupCode;
  readonly onDone: () => void;
}) {
  return (
    <Sheet title={adminStrings.resultTitle} onClose={onDone} dismissible={false}>
      <p className="text-center">
        <bdi className="font-semibold wrap-anywhere">{code.fullName}</bdi>
      </p>
      <p dir="ltr" className="text-center font-mono text-[0.9375rem] whitespace-nowrap">
        <span aria-hidden="true">{code.enrolmentCode}</span>
        <span className="sr-only">{[...code.enrolmentCode].join(' ')}</span>
      </p>
      <p>{adminStrings.validUntil(formatDateTime(new Date(code.expiresAt)))}</p>
      <p className="font-semibold">{adminStrings.handover}</p>
      <Button block onClick={onDone}>
        {adminStrings.done}
      </Button>
    </Sheet>
  );
}
