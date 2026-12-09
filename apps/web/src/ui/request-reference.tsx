// The request ID under an unexpected error, so support can trace it (design §6, V3).
import { strings } from '../platform/i18n/strings.ts';

export function RequestReference({ id }: { readonly id: string }) {
  return (
    <span className="mt-1 block text-xs text-ink-muted">
      {strings.errors.reference}{' '}
      <span dir="ltr" className="font-mono break-all">
        {id}
      </span>
    </span>
  );
}
