import { Alert, Badge, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import {
  client,
  errorMessage,
  fieldErrorMessages,
  hasErrorCode,
  unwrap,
  unwrapWithStatus,
} from '../../api';
import { formatDateTime } from '../../i18n/format';
import { QueryBoundary } from '../QueryBoundary';

/**
 * THE PATTERN for every screen. Copy its structure:
 *  1. A query with loading / error + retry / empty states (QueryBoundary).
 *  2. A form: React Hook Form + Zod, texts from t(), the server's 422 fields shown under the inputs.
 *  3. A mutation: the button is disabled while it runs (REL-2); after a successful save the data is
 *     refetched and the server's version is what is displayed (REL-3).
 * Reachable at /dev/sample in development only.
 */

const skillsKey = ['skills'] as const;

function makeSchema(t: (key: string) => string) {
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, t('dev.sample.nameRequired'))
      .max(80, t('dev.sample.nameTooLong')),
  });
}
type FormValues = z.infer<ReturnType<typeof makeSchema>>;

export function SamplePage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);

  // 1. query
  const skills = useQuery({ queryKey: skillsKey, queryFn: () => unwrap(client.GET('/skills')) });

  // 2. form
  const schema = useMemo(() => makeSchema(t), [t]);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { name: '' } });

  // 3. mutation
  const addSkill = useMutation({
    mutationFn: (values: FormValues) =>
      unwrapWithStatus(client.POST('/skills', { body: { name: values.name } })),
    onSuccess: async ({ data, status }) => {
      // 201 = created, 200 = an entry with that name (ignoring case) already existed (REQ-34).
      setNotice(
        t(status === 201 ? 'dev.sample.added' : 'dev.sample.existing', { name: data.name }),
      );
      reset();
      await queryClient.invalidateQueries({ queryKey: skillsKey }); // show what the server has
    },
    onError: (error) => {
      setNotice(null);
      for (const [field, message] of Object.entries(fieldErrorMessages(error))) {
        if (field === 'name') setError('name', { message });
      }
    },
  });

  const forbidden = hasErrorCode(addSkill.error, 'FORBIDDEN');

  return (
    <Stack gap="lg" maw={560}>
      <div>
        <Title order={2}>{t('dev.sample.title')}</Title>
        <Text c="dimmed">{t('dev.sample.intro')}</Text>
        <Text size="sm" mt="xs">
          {t('dev.sample.dateExample', { date: formatDateTime('2026-11-20T20:59:00Z') })}
        </Text>
      </div>

      <section aria-labelledby="skills-title">
        <Title order={3} id="skills-title" mb="xs">
          {t('dev.sample.skillsTitle')}
        </Title>
        <QueryBoundary
          query={skills}
          isEmpty={(list) => list.length === 0}
          emptyMessage={t('dev.sample.skillsEmpty')}
        >
          {(list) => (
            <Group gap="xs">
              {list.map((skill) => (
                <Badge key={skill.id} variant="light" tt="none">
                  {skill.name}
                </Badge>
              ))}
            </Group>
          )}
        </QueryBoundary>
      </section>

      <section aria-labelledby="form-title">
        <Title order={3} id="form-title" mb="xs">
          {t('dev.sample.formTitle')}
        </Title>
        <form
          noValidate
          onSubmit={(event) => {
            setNotice(null);
            void handleSubmit((values) => addSkill.mutateAsync(values).catch(() => undefined))(
              event,
            );
          }}
        >
          <Stack gap="sm" align="flex-start">
            <TextInput
              w="100%"
              label={t('dev.sample.nameLabel')}
              placeholder={t('dev.sample.namePlaceholder')}
              error={errors.name?.message}
              {...register('name')}
            />
            <Button type="submit" loading={addSkill.isPending} disabled={addSkill.isPending}>
              {t('dev.sample.submit')}
            </Button>
            {notice && (
              <Alert color="green" role="status" w="100%">
                {notice}
              </Alert>
            )}
            {addSkill.isError && !errors.name && (
              <Alert color="red" role="alert" w="100%">
                {forbidden ? t('dev.sample.instructorOnly') : errorMessage(addSkill.error)}
              </Alert>
            )}
          </Stack>
        </form>
      </section>
    </Stack>
  );
}
