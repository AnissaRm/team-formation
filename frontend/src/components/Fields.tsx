import {
  PasswordInput,
  Select,
  TextInput,
  type PasswordInputProps,
  type SelectProps,
  type TextInputProps,
} from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// Label above, hint under the input, error under the input in the negative colour.
// Mantine links label, hint and error to the input (aria-describedby, aria-invalid); the alert role
// announces an error that appears after a failed submit, while the focus is still on the button.
const errorProps = { role: 'alert' };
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
      errorProps={errorProps}
    />
  );
}

export function PasswordField({
  hint,
  ...rest
}: FieldProps & Omit<PasswordInputProps, 'description'>) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  return (
    <PasswordInput
      {...rest}
      visible={visible}
      onVisibilityChange={setVisible}
      // The eye works by keyboard too: one name, pressed or not.
      visibilityToggleFocusable
      visibilityToggleButtonProps={{
        'aria-label': t('components.fields.showPassword'),
        'aria-pressed': visible,
        className: 'ek-field-toggle',
      }}
      description={hint}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      classNames={fieldClassNames}
      errorProps={errorProps}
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
      errorProps={errorProps}
    />
  );
}
