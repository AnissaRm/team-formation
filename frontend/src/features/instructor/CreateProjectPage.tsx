import {
  FileInput,
  Group,
  List,
  NumberInput,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, FormProvider, useForm, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  client,
  errorMessage,
  fieldErrorMessages,
  hasErrorCode,
  unwrap,
  useIdempotencyKey,
  type Schemas,
} from '../../api';
import { Button, SelectField, TextField } from '../../components';
import { formatDateTime } from '../../i18n/format';
import {
  addStudents,
  fetchInstructorProject,
  projectKey,
  projectsKey,
  uploadClassListCsv,
  useInstructorProjects,
} from './api';
import { ClassListSection } from './ClassListSection';
import {
  copySettings,
  EMPTY_FORM,
  formPathOf,
  makeProjectSchema,
  splitEmails,
  toProjectCreate,
  type ProjectFormValues,
} from './projectForm';
import { RequirementsSection } from './RequirementsSection';
import { fieldStyle } from './fieldStyle';
import { Notice } from './ui';
import { ButtonLink } from './ButtonLink';
import './instructor.css';

type Project = Schemas['ProjectInstructorView'];
type AddResult = Schemas['AddStudentsResult'];

/** One class-list call after the project exists: what the server answered, or why it failed. */
interface ListStep {
  kind: 'emails' | 'csv';
  /** What was sent, so a failed step can be sent again. */
  emails: string[];
  file: File | null;
  result?: AddResult;
  error?: unknown;
}

interface Created {
  project: Project;
  steps: ListStep[];
}

const toCount = (value: number | string) => (typeof value === 'number' ? value : '');

/** Create Project (SRS 3.2, REQ-30 – 37): six sections, then the server's version of the project. */
export function CreateProjectPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [idempotencyKey, renewKey] = useIdempotencyKey();
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [unmatched, setUnmatched] = useState<string[]>([]);

  const schema = useMemo(
    () =>
      makeProjectSchema({
        required: t('errors.fields.REQUIRED'),
        minAboveMax: t('instructor.form.errors.minAboveMax'),
        membersAboveMax: (max) => t('instructor.form.errors.membersAboveMax', { max }),
        lockInPast: t('instructor.form.errors.lockInPast'),
        wholeNumber: t('instructor.form.errors.wholeNumber'),
        atLeastOne: t('instructor.form.errors.atLeastOne'),
        duplicateSkill: t('instructor.form.errors.duplicateSkill'),
        duplicateRole: t('instructor.form.errors.duplicateRole'),
      }),
    [t],
  );
  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY_FORM,
  });
  const {
    control,
    register,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors },
  } = form;

  const create = useMutation({
    meta: { silent: true }, // this page shows its own messages
    mutationFn: async (values: ProjectFormValues): Promise<Created> => {
      // 1. The project (flow 13a: the same Idempotency-Key answers the first project again).
      const project = await unwrap(
        client.POST('/projects', {
          body: toProjectCreate(values),
          params: { header: { 'Idempotency-Key': idempotencyKey } },
        }),
      );
      // 2. The class list; the server's {added, duplicates, invalid} is shown as returned (REQ-31).
      const steps: ListStep[] = [];
      const emails = [...splitEmails(values.emailsText), ...values.singleEmails];
      if (emails.length > 0) steps.push(await runStep('emails', project.id, emails, null));
      if (csvFile) steps.push(await runStep('csv', project.id, [], csvFile));
      // 3. REL-3: display what the server has now.
      const fresh = await fetchInstructorProject(project.id).catch(() => project);
      queryClient.setQueryData(projectKey(project.id), fresh);
      await queryClient.invalidateQueries({ queryKey: projectsKey, exact: true });
      return { project: fresh, steps };
    },
    onSuccess: (result) => setCreated(result),
    onError: (error) => {
      // 14a: the server's 422 fields are always shown under the matching inputs.
      const messages = fieldErrorMessages(error);
      const leftover: string[] = [];
      for (const [field, message] of Object.entries(messages)) {
        const path = formPathOf(field);
        if (path)
          setError(path as FieldPath<ProjectFormValues>, { message }, { shouldFocus: true });
        else leftover.push(`${field}: ${message}`);
      }
      setUnmatched(leftover);
    },
  });

  if (created) {
    return (
      <CreatedView
        created={created}
        onUpdate={setCreated}
        onAnother={() => {
          reset(EMPTY_FORM);
          setCsvFile(null);
          setCreated(null);
          create.reset();
          renewKey();
        }}
      />
    );
  }

  const requestsEnabled = watch('requestsEnabled');
  const validation = hasErrorCode(create.error, 'VALIDATION_ERROR');

  return (
    <Stack gap="lg" maw={860}>
      <div>
        <Title order={1} size="h2">
          {t('instructor.form.title')}
        </Title>
        <Text c="dimmed">{t('instructor.form.intro')}</Text>
      </div>

      <CopySettings onCopy={(project) => reset(copySettings(project, form.getValues()))} />

      <FormProvider {...form}>
        <form
          noValidate
          onSubmit={(event) => {
            setUnmatched([]);
            void handleSubmit((values) => create.mutateAsync(values).catch(() => undefined))(event);
          }}
        >
          <Stack gap="md">
            {/* 1. Project details */}
            <section className="ek-form-section" aria-labelledby="section-details">
              <Stack gap="sm">
                <Title order={2} size="h4" id="section-details">
                  {t('instructor.form.details.title')}
                </Title>
                <TextField
                  label={t('instructor.form.details.projectTitle')}
                  withAsterisk
                  error={errors.title?.message}
                  {...register('title')}
                />
                <TextField
                  label={t('instructor.form.details.courseName')}
                  withAsterisk
                  error={errors.courseName?.message}
                  {...register('courseName')}
                />
                <Textarea
                  {...fieldStyle}
                  label={t('instructor.form.details.description')}
                  rows={3}
                  error={errors.description?.message}
                  {...register('description')}
                />
              </Stack>
            </section>

            {/* 2. Class list */}
            <ClassListSection csvFile={csvFile} onCsvFileChange={setCsvFile} />

            {/* 3. Team size */}
            <section className="ek-form-section" aria-labelledby="section-team-size">
              <Stack gap="sm">
                <Title order={2} size="h4" id="section-team-size">
                  {t('instructor.form.teamSize.title')}
                </Title>
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
                  {(['minTeamSize', 'maxTeamSize'] as const).map((name) => (
                    <Controller
                      key={name}
                      control={control}
                      name={name}
                      render={({ field }) => (
                        <NumberInput
                          {...fieldStyle}
                          ref={field.ref}
                          label={t(`instructor.form.teamSize.${name}`)}
                          withAsterisk
                          min={1}
                          allowDecimal={false}
                          allowNegative={false}
                          value={field.value}
                          onChange={(value) => field.onChange(toCount(value))}
                          onBlur={field.onBlur}
                          error={errors[name]?.message}
                        />
                      )}
                    />
                  ))}
                </SimpleGrid>
              </Stack>
            </section>

            {/* 4. Requirements */}
            <RequirementsSection />

            {/* 5. Teammate requests */}
            <section className="ek-form-section" aria-labelledby="section-requests">
              <Stack gap="sm">
                <Title order={2} size="h4" id="section-requests">
                  {t('instructor.form.requests.title')}
                </Title>
                <Controller
                  control={control}
                  name="requestsEnabled"
                  render={({ field }) => (
                    <Switch
                      ref={field.ref}
                      label={t('instructor.form.requests.enabled')}
                      description={t('instructor.form.requests.enabledHint')}
                      checked={field.value}
                      onChange={(event) => field.onChange(event.currentTarget.checked)}
                    />
                  )}
                />
                {requestsEnabled && (
                  <Controller
                    control={control}
                    name="maxLinks"
                    render={({ field }) => (
                      <NumberInput
                        {...fieldStyle}
                        ref={field.ref}
                        maw={260}
                        label={t('instructor.form.requests.maxLinks')}
                        description={t('instructor.form.requests.maxLinksHint')}
                        withAsterisk
                        min={1}
                        allowDecimal={false}
                        allowNegative={false}
                        value={field.value}
                        onChange={(value) => field.onChange(toCount(value))}
                        onBlur={field.onBlur}
                        error={errors.maxLinks?.message}
                      />
                    )}
                  />
                )}
              </Stack>
            </section>

            {/* 6. Profile lock date */}
            <section className="ek-form-section" aria-labelledby="section-lock">
              <Stack gap="sm">
                <Title order={2} size="h4" id="section-lock">
                  {t('instructor.form.lock.title')}
                </Title>
                <TextField
                  maw={320}
                  type="datetime-local"
                  label={t('instructor.form.lock.lockAt')}
                  hint={t('instructor.form.lock.hint')}
                  withAsterisk
                  error={errors.lockAt?.message}
                  {...register('lockAt')}
                />
              </Stack>
            </section>

            {create.isError && (
              <Notice tone="negative" title={t('instructor.form.errors.notSaved')}>
                <p>
                  {validation
                    ? t('instructor.form.errors.checkFields')
                    : errorMessage(create.error)}
                </p>
                {unmatched.length > 0 && (
                  <List size="sm" mt="xs">
                    {unmatched.map((line) => (
                      <List.Item key={line}>{line}</List.Item>
                    ))}
                  </List>
                )}
              </Notice>
            )}

            <Group justify="flex-end" gap="sm">
              <ButtonLink to="/instructor" kind="ghost">
                {t('instructor.form.cancel')}
              </ButtonLink>
              <Button type="submit" loading={create.isPending}>
                {t('instructor.form.submit')}
              </Button>
            </Group>
          </Stack>
        </form>
      </FormProvider>
    </Stack>
  );
}

async function runStep(
  kind: ListStep['kind'],
  projectId: string,
  emails: string[],
  file: File | null,
): Promise<ListStep> {
  try {
    const result =
      kind === 'csv' && file
        ? await uploadClassListCsv(projectId, file)
        : await addStudents(projectId, emails);
    return { kind, emails, file, result };
  } catch (error) {
    return { kind, emails, file, error };
  }
}

/** Flow 3a / REQ-37: pick an earlier project; everything except the class list is pre-filled. */
function CopySettings({ onCopy }: { onCopy: (project: Project) => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const projects = useInstructorProjects();
  const [selected, setSelected] = useState<string | null>(null);
  const copy = useMutation({
    meta: { silent: true },
    mutationFn: (id: string) =>
      queryClient.fetchQuery({
        queryKey: projectKey(id),
        queryFn: () => fetchInstructorProject(id),
      }),
    onSuccess: onCopy,
  });

  const list = projects.data ?? [];
  if (list.length === 0) return null;

  return (
    <Stack gap={4}>
      <Group align="flex-start" gap="xs" wrap="wrap">
        <SelectField
          style={{ flex: '1 1 240px' }}
          label={t('instructor.form.copy.label')}
          hint={t('instructor.form.copy.hint')}
          placeholder={t('instructor.form.copy.placeholder')}
          data={list.map((p) => ({ value: p.id, label: `${p.title} (${p.courseName})` }))}
          value={selected}
          onChange={setSelected}
          searchable
        />
        <Button
          kind="secondary"
          className="ek-inline-submit"
          disabled={!selected}
          loading={copy.isPending}
          onClick={() => selected && copy.mutate(selected)}
        >
          {t('instructor.form.copy.submit')}
        </Button>
      </Group>
      {copy.isSuccess && (
        <Text size="sm" role="status">
          {t('instructor.form.copy.done', { title: copy.data.title })}
        </Text>
      )}
      {copy.isError && (
        <Notice tone="negative">
          <p>{errorMessage(copy.error)}</p>
        </Notice>
      )}
    </Stack>
  );
}

/** After "Create": the project as the server returned it, and each class-list answer as returned. */
function CreatedView({
  created,
  onUpdate,
  onAnother,
}: {
  created: Created;
  onUpdate: (next: Created) => void;
  onAnother: () => void;
}) {
  const { t } = useTranslation();
  const { project, steps } = created;

  return (
    <Stack gap="lg" maw={720}>
      <Notice tone="positive" title={t('instructor.created.title')}>
        <p>{t('instructor.created.body', { title: project.title })}</p>
      </Notice>

      <section className="ek-form-section" aria-labelledby="created-summary">
        <Stack gap={6}>
          <Title order={2} size="h4" id="created-summary">
            {project.title}
          </Title>
          <Text size="sm" c="dimmed">
            {project.courseName}
          </Text>
          <Text size="sm">
            {t('instructor.created.teamSize', {
              min: project.minTeamSize,
              max: project.maxTeamSize,
            })}
          </Text>
          <Text size="sm">
            {t('instructor.created.lockAt', { date: formatDateTime(project.lockAt) })}
          </Text>
          <Text size="sm">
            {t('instructor.created.students', { count: project.counts.students })}
          </Text>
        </Stack>
      </section>

      {steps.map((step, i) => (
        <section
          className="ek-form-section"
          key={step.kind}
          aria-labelledby={`created-step-${step.kind}`}
        >
          <Stack gap={6}>
            <Title order={3} size="h5" id={`created-step-${step.kind}`}>
              {t(`instructor.created.step.${step.kind}`)}
            </Title>
            {step.result ? (
              <ClassListResult result={step.result} />
            ) : (
              <FailedStep
                step={step}
                onRetry={async (file) => {
                  const again = await runStep(step.kind, project.id, step.emails, file);
                  const fresh = await fetchInstructorProject(project.id).catch(() => project);
                  onUpdate({ project: fresh, steps: steps.map((s, j) => (j === i ? again : s)) });
                }}
              />
            )}
          </Stack>
        </section>
      ))}

      <Group gap="sm">
        <ButtonLink to="/instructor">{t('instructor.created.toDashboard')}</ButtonLink>
        <Button kind="secondary" onClick={onAnother}>
          {t('instructor.created.another')}
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * A class-list call that failed after the project was created. The entered addresses are kept and
 * can be sent again (14b); an unreadable CSV asks for a corrected file (flow 4a).
 */
function FailedStep({
  step,
  onRetry,
}: {
  step: ListStep;
  onRetry: (file: File | null) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const unreadable = hasErrorCode(step.error, 'CSV_UNREADABLE');
  const [file, setFile] = useState<File | null>(unreadable ? null : step.file);

  const retry = async () => {
    setPending(true);
    try {
      await onRetry(file);
    } finally {
      setPending(false);
    }
  };

  return (
    <Notice tone="negative">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">
          {t('instructor.created.stepFailed', { reason: errorMessage(step.error) })}
        </Text>
        {step.kind === 'csv' && unreadable && (
          <FileInput
            {...fieldStyle}
            w="100%"
            label={t('instructor.form.classList.csvAgain')}
            accept=".csv,text/csv"
            value={file}
            onChange={setFile}
            placeholder={t('instructor.form.classList.csvPlaceholder')}
          />
        )}
        <Button
          size="compact-sm"
          kind="secondary"
          loading={pending}
          disabled={step.kind === 'csv' && !file}
          onClick={() => void retry()}
        >
          {t(
            step.kind === 'csv' && unreadable ? 'instructor.created.upload' : 'common.status.retry',
          )}
        </Button>
      </Stack>
    </Notice>
  );
}

export function ClassListResult({ result }: { result: AddResult }) {
  const { t } = useTranslation();
  return (
    <Stack gap={4}>
      <Text size="sm">{t('instructor.created.added', { count: result.added })}</Text>
      {result.duplicates > 0 && (
        <Text size="sm">{t('instructor.created.duplicates', { count: result.duplicates })}</Text>
      )}
      {result.invalid.length > 0 && (
        <div>
          <Text size="sm" c="red.8">
            {t('instructor.created.invalid', { count: result.invalid.length })}
          </Text>
          <List size="sm" aria-label={t('instructor.created.invalidList')}>
            {result.invalid.map((email) => (
              <List.Item key={email}>{email}</List.Item>
            ))}
          </List>
        </div>
      )}
    </Stack>
  );
}
