import { Group, NumberInput, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useFieldArray, useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  client,
  errorMessage,
  fieldErrorMessages,
  unwrapWithStatus,
  type Schemas,
} from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { Button, SelectField, TextField } from '../../components';
import { skillsKey, teamRolesKey, useSkills, useTeamRoles } from './api';
import { LEVELS, type ProjectFormValues } from './projectForm';
import { fieldStyle } from './fieldStyle';
import { Notice } from './ui';

const toCount = (value: number | string) => (typeof value === 'number' ? value : '');

/**
 * Section 4, requirements (REQ-33 – 35): required skills with minimum level and members per team,
 * preferred roles with members per team, experience, minimum shared hours. All optional (A7).
 */
export function RequirementsSection() {
  const { t } = useTranslation();
  const {
    control,
    formState: { errors },
  } = useFormContext<ProjectFormValues>();

  return (
    <section className="ek-form-section" aria-labelledby="section-requirements">
      <Stack gap="lg">
        <div>
          <Title order={2} size="h4" id="section-requirements">
            {t('instructor.form.requirements.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('instructor.form.requirements.intro')}
          </Text>
        </div>
        <SkillRequirements />
        <RoleRequirements />
        <Controller
          control={control}
          name="experienceRequired"
          render={({ field }) => (
            <Switch
              ref={field.ref}
              label={t('instructor.form.requirements.experience')}
              description={t('instructor.form.requirements.experienceHint')}
              checked={field.value}
              onChange={(event) => field.onChange(event.currentTarget.checked)}
            />
          )}
        />
        <Controller
          control={control}
          name="minSharedHours"
          render={({ field }) => (
            <NumberInput
              {...fieldStyle}
              ref={field.ref}
              maw={260}
              label={t('instructor.form.requirements.sharedHours')}
              description={t('instructor.form.requirements.sharedHoursHint')}
              min={0}
              max={98}
              allowDecimal={false}
              allowNegative={false}
              value={field.value}
              onChange={(value) => field.onChange(toCount(value))}
              onBlur={field.onBlur}
              error={errors.minSharedHours?.message}
            />
          )}
        />
      </Stack>
    </section>
  );
}

function SkillRequirements() {
  const { t } = useTranslation();
  const skills = useSkills();
  const {
    control,
    getValues,
    formState: { errors },
  } = useFormContext<ProjectFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'skills' });
  const levels = LEVELS.map((level) => ({ value: level, label: t(`instructor.level.${level}`) }));

  const addRow = (skillId = '') => append({ skillId, minLevel: 'beginner', membersNeeded: 1 });

  return (
    <Stack gap="xs" component="fieldset" style={{ border: 0, padding: 0, margin: 0 }}>
      <Title order={3} size="h5" component="legend">
        {t('instructor.form.skills.title')}
      </Title>
      <QueryBoundary query={skills}>
        {(list) => {
          const options = list.map((s) => ({ value: s.id, label: s.name }));
          return (
            <Stack gap="xs">
              {fields.length === 0 && (
                <Text size="sm" c="dimmed">
                  {t('instructor.form.skills.none')}
                </Text>
              )}
              {fields.map((row, i) => (
                <div className="ek-requirement-row" key={row.id}>
                  <Controller
                    control={control}
                    name={`skills.${i}.skillId`}
                    render={({ field }) => (
                      <SelectField
                        ref={field.ref}
                        label={t('instructor.form.skills.skill', { n: i + 1 })}
                        data={options}
                        searchable
                        nothingFoundMessage={t('instructor.form.skills.notFound')}
                        value={field.value || null}
                        onChange={(value) => field.onChange(value ?? '')}
                        error={errors.skills?.[i]?.skillId?.message}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name={`skills.${i}.minLevel`}
                    render={({ field }) => (
                      <SelectField
                        ref={field.ref}
                        label={t('instructor.form.skills.minLevel')}
                        data={levels}
                        allowDeselect={false}
                        value={field.value}
                        onChange={(value) => value && field.onChange(value)}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name={`skills.${i}.membersNeeded`}
                    render={({ field }) => (
                      <NumberInput
                        {...fieldStyle}
                        ref={field.ref}
                        label={t('instructor.form.skills.members')}
                        min={1}
                        allowDecimal={false}
                        allowNegative={false}
                        value={field.value}
                        onChange={(value) => field.onChange(toCount(value))}
                        onBlur={field.onBlur}
                        error={errors.skills?.[i]?.membersNeeded?.message}
                      />
                    )}
                  />
                  <Button
                    kind="ghost"
                    size="sm"
                    className="ek-row-remove"
                    onClick={() => remove(i)}
                    aria-label={t('instructor.form.skills.remove', { n: i + 1 })}
                  >
                    {t('instructor.form.remove')}
                  </Button>
                </div>
              ))}
              <Group>
                <Button kind="secondary" size="sm" onClick={() => addRow()}>
                  {t('instructor.form.skills.add')}
                </Button>
              </Group>
              <AddListEntry
                kind="skill"
                onUse={(entry) => {
                  if (!getValues('skills').some((s) => s.skillId === entry.id)) addRow(entry.id);
                }}
              />
            </Stack>
          );
        }}
      </QueryBoundary>
    </Stack>
  );
}

function RoleRequirements() {
  const { t } = useTranslation();
  const roles = useTeamRoles();
  const {
    control,
    getValues,
    formState: { errors },
  } = useFormContext<ProjectFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'roles' });

  const addRow = (roleId = '') => append({ roleId, membersNeeded: 1 });

  return (
    <Stack gap="xs" component="fieldset" style={{ border: 0, padding: 0, margin: 0 }}>
      <Title order={3} size="h5" component="legend">
        {t('instructor.form.roles.title')}
      </Title>
      <QueryBoundary query={roles}>
        {(list) => {
          const options = list.map((r) => ({ value: r.id, label: r.name }));
          return (
            <Stack gap="xs">
              {fields.length === 0 && (
                <Text size="sm" c="dimmed">
                  {t('instructor.form.roles.none')}
                </Text>
              )}
              {fields.map((row, i) => (
                <div className="ek-requirement-row" data-kind="role" key={row.id}>
                  <Controller
                    control={control}
                    name={`roles.${i}.roleId`}
                    render={({ field }) => (
                      <SelectField
                        ref={field.ref}
                        label={t('instructor.form.roles.role', { n: i + 1 })}
                        data={options}
                        searchable
                        nothingFoundMessage={t('instructor.form.roles.notFound')}
                        value={field.value || null}
                        onChange={(value) => field.onChange(value ?? '')}
                        error={errors.roles?.[i]?.roleId?.message}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name={`roles.${i}.membersNeeded`}
                    render={({ field }) => (
                      <NumberInput
                        {...fieldStyle}
                        ref={field.ref}
                        label={t('instructor.form.roles.members')}
                        min={1}
                        allowDecimal={false}
                        allowNegative={false}
                        value={field.value}
                        onChange={(value) => field.onChange(toCount(value))}
                        onBlur={field.onBlur}
                        error={errors.roles?.[i]?.membersNeeded?.message}
                      />
                    )}
                  />
                  <Button
                    kind="ghost"
                    size="sm"
                    className="ek-row-remove"
                    onClick={() => remove(i)}
                    aria-label={t('instructor.form.roles.remove', { n: i + 1 })}
                  >
                    {t('instructor.form.remove')}
                  </Button>
                </div>
              ))}
              <Group>
                <Button kind="secondary" size="sm" onClick={() => addRow()}>
                  {t('instructor.form.roles.add')}
                </Button>
              </Group>
              <AddListEntry
                kind="role"
                onUse={(entry) => {
                  if (!getValues('roles').some((r) => r.roleId === entry.id)) addRow(entry.id);
                }}
              />
            </Stack>
          );
        }}
      </QueryBoundary>
    </Stack>
  );
}

type Entry = Schemas['Skill'] | Schemas['TeamRole'];

/**
 * Flow 7a / REQ-34: add a skill or role that is not in the shared list yet. If the name exists
 * (ignoring case) the server answers 200 with the existing entry, and that entry is used.
 */
function AddListEntry({ kind, onUse }: { kind: 'skill' | 'role'; onUse: (entry: Entry) => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const prefix = kind === 'skill' ? 'instructor.form.skills' : 'instructor.form.roles';

  const add = useMutation({
    mutationFn: (value: string) =>
      kind === 'skill'
        ? unwrapWithStatus(client.POST('/skills', { body: { name: value } }))
        : unwrapWithStatus(client.POST('/team-roles', { body: { name: value } })),
    meta: { silent: true },
    onSuccess: async ({ data, status }) => {
      setNotice(t(`${prefix}.${status === 201 ? 'created' : 'existing'}`, { name: data.name }));
      setName('');
      await queryClient.invalidateQueries({
        queryKey: kind === 'skill' ? skillsKey : teamRolesKey,
      });
      onUse(data);
    },
    onError: () => setNotice(null),
  });

  const submit = () => {
    const value = name.trim();
    if (value) add.mutate(value);
  };

  return (
    <Stack gap={4}>
      <Group align="flex-start" gap="xs" wrap="wrap">
        <TextField
          style={{ flex: '1 1 220px' }}
          label={t(`${prefix}.newLabel`)}
          hint={t(`${prefix}.newHint`)}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          error={fieldErrorMessages(add.error).name}
        />
        <Button
          kind="secondary"
          className="ek-inline-submit"
          onClick={submit}
          loading={add.isPending}
          disabled={!name.trim()}
        >
          {t(`${prefix}.newSubmit`)}
        </Button>
      </Group>
      {notice && (
        <Text size="sm" role="status">
          {notice}
        </Text>
      )}
      {add.isError && !fieldErrorMessages(add.error).name && (
        <Notice tone="negative">
          <p>{errorMessage(add.error)}</p>
        </Notice>
      )}
    </Stack>
  );
}
