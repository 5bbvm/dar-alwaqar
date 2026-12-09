// Password field with a show/hide toggle (T0.7 design §5.1, V4). A revealed password gets
// dir="auto", so Latin passwords read left to right inside the RTL form.
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { strings } from '../platform/i18n/strings.ts';
import { Icon } from './icon.tsx';
import { TextField, type TextFieldProps } from './text-field.tsx';

export function PasswordField(props: Omit<TextFieldProps, 'type' | 'trailing' | 'dir'>) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      {...props}
      type={shown ? 'text' : 'password'}
      dir={shown ? 'auto' : undefined}
      spellCheck={false}
      autoCapitalize="off"
      trailing={
        <button
          type="button"
          aria-pressed={shown}
          aria-label={shown ? strings.login.hidePassword : strings.login.showPassword}
          onClick={() => setShown((value) => !value)}
          className="flex size-11 items-center justify-center rounded-card text-ink-muted"
        >
          <Icon icon={shown ? EyeOff : Eye} />
        </button>
      }
    />
  );
}
