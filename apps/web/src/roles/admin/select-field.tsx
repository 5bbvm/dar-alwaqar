// A choice from a list, as the device shows it: the phone's own picker, with a label and an error like a text
// field's (T1.4).
import { type Ref, useId } from 'react';
import { Icon } from '../../ui/icon.tsx';
import { ChevronDown } from '../../ui/icons.ts';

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
      <div className="relative">
        <select
          id={id}
          ref={selectRef}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => onChoose(event.target.value)}
          className={`min-h-12 w-full appearance-none rounded-card border bg-surface-raised ps-3 pe-10 text-base text-ink ${error ? 'border-danger' : 'border-line-strong'}`}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center">
          <Icon icon={ChevronDown} size={16} />
        </span>
      </div>
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
