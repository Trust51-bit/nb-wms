import { Field } from '../components/Field.js';

/** One-line text input wired to its label, hint and error. */
export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  maxLength,
  mono = false,
  type = 'text',
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  maxLength?: number;
  mono?: boolean;
  type?: 'text' | 'date';
  autoFocus?: boolean;
}) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(props) => (
        <input
          {...props}
          className={mono ? 'input mono' : 'input'}
          type={type}
          autoComplete="off"
          spellCheck={false}
          {...(maxLength === undefined ? {} : { maxLength })}
          // biome-ignore lint/a11y/noAutofocus: the first field of a freshly opened panel
          autoFocus={autoFocus}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}
