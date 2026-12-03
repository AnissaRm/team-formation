import {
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
import { Controller, FormProvider, useForm, useWatch, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { errorMessage, fieldErrorMessages, hasErrorCode, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { Button, TextField } from '../../components';
import { projectKey, projectsKey, updateProject, useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import { fieldStyle } from './fieldStyle';
import {
  copySettings,
  EMPTY_FORM,
  formPathOf,
  makeProjectSchema,
  toProjectUpdate,
  type ProjectFormValues,
} from './projectForm';
import type { ProjectPageState } from './ProjectPage';
import { RequirementsSection } from './RequirementsSection';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];

const toCount = (value: number | string) => (typeof value === 'number' ? value : '');

/** Edit Project (REQ-36, REQ-38 – 40): the Create Project settings, without the class list. */
export function EditProjectPage() {
  const { id = '' } = useParams();
  const project = useInstructorProject(id);
  return (
    <QueryBoundary query={project}>
      {(data) => <EditForm key={data.id} project={data} />}
    </QueryBoundary>
  );
}

/** The lock date has passed once the server says so, or once its time is behind us (REQ-38). */
function lockHasPassed(project: Project, now = Date.now()): boolean {
  return project.lockedAt !== null || Date.parse(project.lockAt) <= now;
}

function EditForm({ project }: { project: Project }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const projectPath = `/instructor/projects/${project.id}`;
  const initial = useMemo(() => copySettings(project, EMPTY_FORM), [project]);
  const lockPassed = lockHasPassed(project);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [nothingChanged, setNothingChanged] = useState(false);

  const schema = useMemo(
    () =>
      makeProjectSchema(
        {
          required: t('errors.fields.REQUIRED'),
          minAboveMax: t('instructor.form.errors.minAboveMax'),
          membersAboveMax: (max) => t('instructor.form.errors.membersAboveMax', { max }),
          lockInPast: t('instructor.form.errors.lockInPast'),
          wholeNumber: t('instructor.form.errors.wholeNumber'),
          atLeastOne: t('instructor.form.errors.atLeastOne'),
          duplicateSkill: t('instructor.form.errors.duplicateSkill'),
          duplicateRole: t('instructor.form.errors.duplicateRole'),
        },
        Date.now,
        { unchangedLockAt: initial.lockAt },
      ),
    [t, initial.lockAt],
  );
  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial,
  });
  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = form;
  const [requestsEnabled, maxLinks, lockAt] = useWatch({
    control,
    name: ['requestsEnabled', 'maxLinks', 'lockAt'],
  });

  const save = useMutation({
    meta: { silent: true }, // this page shows its own messages
    mutationFn: (body: Schemas['ProjectUpdate']) => updateProject(project.id, body),
    onSuccess: async (saved) => {
      // REL-3: the project page shows what the server has now.
      queryClient.setQueryData(projectKey(project.id), saved);
      await queryClient.invalidateQueries({ queryKey: projectsKey, exact: true });
      const state: ProjectPageState = { saved: true };
      void navigate(projectPath, { state });
    },
    onError: (error) => {
      const messages = fieldErrorMessages(error);
      const leftover: string[] = [];
      for (const [field, message] of Object.entries(messages)) {
        const path = formPathOf(field);
        if (path)
          setError(path as FieldPath<ProjectFormValues>, { message }, { shouldFocus: true });
        else leftover.push(`${field}: ${message}`);
      }
      setUnmatched(leftover);
      // The lock date passed or the teams were published meanwhile: load the new state.
      if (hasErrorCode(error, 'LOCK_DATE_PASSED') || hasErrorCode(error, 'PROJECT_PUBLISHED'))
        void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
    },
  });

  if (project.state === 'published') {
    return (
      <Stack gap="lg" maw={720}>
        <Title order={1} size="h2">
          {t('projectPage.edit.title')}
        </Title>
        <Notice tone="info">
          <p>{t('projectPage.edit.published')}</p>
        </Notice>
        <Group>
          <ButtonLink to={projectPath} kind="secondary">
            {t('projectPage.back')}
          </ButtonLink>
        </Group>
      </Stack>
    );
  }

  // REQ-40 and REQ-39: say what a change does to requests and notifications before it is saved.
  const turnsRequestsOff = project.requestsEnabled && !requestsEnabled;
  const lowersMaxLinks =
    project.requestsEnabled &&
    requestsEnabled &&
    typeof maxLinks === 'number' &&
    project.maxLinks !== null &&
    maxLinks < project.maxLinks;
  const movesLock = !lockPassed && lockAt !== initial.lockAt;
  const validation = hasErrorCode(save.error, 'VALIDATION_ERROR');

  const onSubmit = (values: ProjectFormValues) => {
    setUnmatched([]);
    const body = toProjectUpdate(values, project);
    if (Object.keys(body).length === 0) {
      setNothingChanged(true);
      return;
    }
    setNothingChanged(false);
    return save.mutateAsync(body).catch(() => undefined);
  };

  return (
    <Stack gap="lg" maw={860}>
      <div>
        <Text size="sm" c="dimmed">
          {project.title}
        </Text>
        <Title order={1} size="h2">
          {t('projectPage.edit.title')}
        </Title>
        <Text c="dimmed">{t('projectPage.edit.intro')}</Text>
      </div>

      <FormProvider {...form}>
        <form noValidate onSubmit={(event) => void handleSubmit(onSubmit)(event)}>
          <Stack gap="md">
            <section className="ek-form-section" aria-labelledby="edit-details">
              <Stack gap="sm">
                <Title order={2} size="h4" id="edit-details">
                  {t('projectPage.edit.details')}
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

            <section className="ek-form-section" aria-labelledby="edit-team-size">
              <Stack gap="sm">
                <Title order={2} size="h4" id="edit-team-size">
                  {t('projectPage.edit.teamSize')}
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

            <RequirementsSection />

            <section className="ek-form-section" aria-labelledby="edit-requests">
              <Stack gap="sm">
                <Title order={2} size="h4" id="edit-requests">
                  {t('projectPage.edit.requests')}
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
                {turnsRequestsOff && (
                  <Notice tone="caution">
                    <p>{t('projectPage.edit.requestsOffWarning')}</p>
                  </Notice>
                )}
                {lowersMaxLinks && (
                  <Notice tone="caution">
                    <p>{t('projectPage.edit.maxLinksWarning')}</p>
                  </Notice>
                )}
              </Stack>
            </section>

            <section className="ek-form-section" aria-labelledby="edit-lock">
              <Stack gap="sm">
                <Title order={2} size="h4" id="edit-lock">
                  {t('projectPage.edit.lock')}
                </Title>
                <TextField
                  maw={320}
                  type="datetime-local"
                  label={t('instructor.form.lock.lockAt')}
                  hint={
                    lockPassed ? t('projectPage.edit.lockPassed') : t('instructor.form.lock.hint')
                  }
                  withAsterisk
                  readOnly={lockPassed}
                  error={errors.lockAt?.message}
                  {...register('lockAt')}
                />
                {movesLock && (
                  <Notice tone="info">
                    <p>{t('projectPage.edit.lockNotify')}</p>
                  </Notice>
                )}
              </Stack>
            </section>

            {nothingChanged && (
              <Notice tone="info">
                <p>{t('projectPage.edit.nothingChanged')}</p>
              </Notice>
            )}

            {save.isError && (
              <Notice tone="negative" title={t('projectPage.edit.notSaved')}>
                <p>
                  {validation ? t('instructor.form.errors.checkFields') : errorMessage(save.error)}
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
              <ButtonLink to={projectPath} kind="ghost">
                {t('projectPage.edit.cancel')}
              </ButtonLink>
              <Button type="submit" loading={save.isPending}>
                {t('projectPage.edit.submit')}
              </Button>
            </Group>
          </Stack>
        </form>
      </FormProvider>
    </Stack>
  );
}
