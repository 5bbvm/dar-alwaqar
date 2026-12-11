// Text field (T0.7 design §6, V4): a label always visible above the field, optional help, and an
// error linked with aria-describedby. Paste is always allowed (WCAG 3.3.8).
import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from 'react';

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'children'> {
  readonly label: string;
  readonly help?: ReactNode;
  readonly error?: string | undefined;
  /** A control drawn inside the field at its end, such as the password toggle. */
  readonly trailing?: ReactNode;
  readonly inputRef?: Ref<HTMLInputElement>;
  /** Extra classes for the input itself, such as the login code's letter spacing. */
  readonly inputClassName?: string;
}

export function TextField({
  label,
  help,
  error,
  trailing,
  inputRef,
  inputClassName = '',
  ...input
}: TextFieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          {...input}
          id={id}
          ref={inputRef}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={`min-h-12 w-full rounded-card border bg-surface-raised px-3 text-base text-ink placeholder:text-placeholder read-only:bg-surface ${error ? 'border-danger' : 'border-line-strong'} ${trailing ? 'pe-12' : ''} ${inputClassName}`}
        />
        {trailing ? (
          <div className="absolute inset-y-0 end-0 flex items-center">{trailing}</div>
        ) : null}
      </div>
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
