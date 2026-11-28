import { CloseButton, FileInput, Group, List, Stack, Text, Textarea, Title } from '@mantine/core';
import { useState, type KeyboardEvent } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../components';
import { fieldStyle } from './fieldStyle';
import { previewClassList, splitEmails, type ProjectFormValues } from './projectForm';

interface ClassListSectionProps {
  csvFile: File | null;
  onCsvFileChange: (file: File | null) => void;
}

/**
 * Section 2, class list (REQ-31, flow steps 4–5): paste, CSV upload, or one by one.
 * The preview here is only a hint; after "Create" the numbers the server returns are shown.
 */
export function ClassListSection({ csvFile, onCsvFileChange }: ClassListSectionProps) {
  const { t } = useTranslation();
  const {
    register,
    setValue,
    control,
    formState: { errors },
  } = useFormContext<ProjectFormValues>();
  const [emailsText, singleEmails] = useWatch({ control, name: ['emailsText', 'singleEmails'] });
  const [single, setSingle] = useState('');

  const preview = previewClassList([...splitEmails(emailsText), ...singleEmails]);

  const addSingle = () => {
    const email = single.trim();
    if (!email) return;
    setValue('singleEmails', [...singleEmails, email], { shouldDirty: true });
    setSingle('');
  };
  const onSingleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault(); // Enter adds the student, it does not submit the whole form
      addSingle();
    }
  };

  return (
    <section className="ek-form-section" aria-labelledby="section-class-list">
      <Stack gap="sm">
        <Title order={2} size="h4" id="section-class-list">
          {t('instructor.form.classList.title')}
        </Title>
        <Text size="sm" c="dimmed">
          {t('instructor.form.classList.intro')}
        </Text>

        <Textarea
          {...fieldStyle}
          label={t('instructor.form.classList.paste')}
          description={t('instructor.form.classList.pasteHint')}
          rows={4}
          error={errors.emailsText?.message}
          {...register('emailsText')}
        />

        <Group align="flex-end" gap="xs" wrap="nowrap">
          <TextField
            style={{ flex: 1 }}
            label={t('instructor.form.classList.single')}
            type="email"
            value={single}
            onChange={(event) => setSingle(event.currentTarget.value)}
            onKeyDown={onSingleKey}
          />
          <Button kind="secondary" onClick={addSingle} disabled={!single.trim()}>
            {t('instructor.form.classList.addSingle')}
          </Button>
        </Group>
        {singleEmails.length > 0 && (
          <List size="sm" spacing={2} aria-label={t('instructor.form.classList.singleList')}>
            {singleEmails.map((email, i) => (
              <List.Item key={`${email}-${i}`}>
                <Group gap={4} wrap="nowrap">
                  <span>{email}</span>
                  <CloseButton
                    size="sm"
                    aria-label={t('instructor.form.classList.removeSingle', { email })}
                    onClick={() =>
                      setValue(
                        'singleEmails',
                        singleEmails.filter((_, j) => j !== i),
                        { shouldDirty: true },
                      )
                    }
                  />
                </Group>
              </List.Item>
            ))}
          </List>
        )}

        <FileInput
          {...fieldStyle}
          label={t('instructor.form.classList.csv')}
          description={t('instructor.form.classList.csvHint')}
          accept=".csv,text/csv"
          clearable
          value={csvFile}
          onChange={onCsvFileChange}
          placeholder={t('instructor.form.classList.csvPlaceholder')}
        />

        {(preview.valid.length > 0 || preview.invalid.length > 0) && (
          <div role="status" aria-live="polite">
            <Text size="sm">
              {t('instructor.form.classList.previewValid', { count: preview.valid.length })}
              {preview.duplicates > 0 &&
                ` ${t('instructor.form.classList.previewDuplicates', { count: preview.duplicates })}`}
            </Text>
            {preview.invalid.length > 0 && (
              <Text size="sm" c="red.8">
                {t('instructor.form.classList.previewInvalid', {
                  count: preview.invalid.length,
                  emails: preview.invalid.join(', '),
                })}
              </Text>
            )}
          </div>
        )}
      </Stack>
    </section>
  );
}
