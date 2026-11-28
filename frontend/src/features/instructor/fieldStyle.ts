/**
 * Lina's field look (label above, hint and error under the input; ek-field classes from
 * src/components/Fields.tsx) for the Mantine inputs that have no shared wrapper yet:
 * NumberInput, Textarea, FileInput.
 */
export const fieldStyle = {
  classNames: {
    label: 'ek-field-label',
    input: 'ek-field-input',
    description: 'ek-field-hint',
    error: 'ek-field-error',
  },
  inputWrapperOrder: ['label', 'input', 'description', 'error'] as (
    'label' | 'input' | 'description' | 'error'
  )[],
};
