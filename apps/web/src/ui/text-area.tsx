// Text area (T2.4): a text field for more than one line, with its label and help always visible. It grows with the
// text. The browser neither keeps the text nor sends it to a spelling service: it can be about a child.
import { type ReactNode, useId } from 'react';

export function TextArea({
  label,
  value,
  onChange,
  help,
  error,
  readOnly = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly help?: ReactNode;
  readonly error?: string | undefined;
  readonly readOnly?: boolean;
}) {
  const id = useId();
  const [helpId, errorId] = [`${id}-help`, `${id}-error`];
  const describedBy = [help ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <textarea
        id={id}
        rows={2}
        dir="auto"
        autoComplete="off"
        spellCheck={false}
        value={value}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`field-sizing-content min-h-20 scroll-mb-40 w-full resize-none rounded-card border bg-surface-raised px-3 py-2 text-base text-ink read-only:bg-surface ${error ? 'border-danger' : 'border-line-strong'}`}
      />
      {help ? (
        <div id={helpId} className="text-sm text-ink-muted">
          {help}
        </div>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
