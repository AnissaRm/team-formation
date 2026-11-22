import {
  PasswordInput,
  Select,
  TextInput,
  type PasswordInputProps,
  type SelectProps,
  type TextInputProps,
} from '@mantine/core';

// Label above, hint under the input, error under the input in the negative colour.
// Mantine links label, hint and error to the input (aria-describedby, aria-invalid).
const fieldClassNames = {
  label: 'ek-field-label',
  input: 'ek-field-input',
  description: 'ek-field-hint',
  error: 'ek-field-error',
};

export interface FieldProps {
  label: string;
  /** Help text under the input, e.g. "Use at least 8 characters." (D7). */
  hint?: string;
  /** Message already translated, e.g. from fieldErrorMessages(). */
  error?: string;
}

export function TextField({ hint, ...rest }: FieldProps & Omit<TextInputProps, 'description'>) {
  return (
    <TextInput
      {...rest}
      description={hint}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      classNames={fieldClassNames}
    />
  );
}

export function PasswordField({
  hint,
  ...rest
}: FieldProps & Omit<PasswordInputProps, 'description'>) {
  return (
    <PasswordInput
      {...rest}
      description={hint}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      classNames={fieldClassNames}
    />
  );
}

export function SelectField({ hint, ...rest }: FieldProps & Omit<SelectProps, 'description'>) {
  return (
    <Select
      {...rest}
      description={hint}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      classNames={fieldClassNames}
    />
  );
}
