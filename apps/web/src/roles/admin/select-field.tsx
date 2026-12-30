// A choice from a list, as the device shows it: the phone's own picker, with a label and an error like a text
// field's (T1.4).
import { type Ref, useId } from 'react';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export function SelectField({
  label,
  options,
  value,
  error,
  disabled = false,
  selectRef,
  onChoose,
}: {
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly value: string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  readonly selectRef?: Ref<HTMLSelectElement> | undefined;
  readonly onChoose: (value: string) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <select
        id={id}
        ref={selectRef}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChoose(event.target.value)}
        className={`min-h-12 w-full rounded-card border bg-surface-raised px-3 text-base text-ink ${error ? 'border-danger' : 'border-line-strong'}`}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
