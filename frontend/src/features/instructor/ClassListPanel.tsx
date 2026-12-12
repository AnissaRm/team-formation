import {
  FileInput,
  Group,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
  VisuallyHidden,
} from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage, hasErrorCode, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { Button, StatusBadge, type StatusKind } from '../../components';
import {
  addStudents,
  classListKey,
  projectKey,
  projectsKey,
  removeStudent,
  uploadClassListCsv,
  useClassList,
} from './api';
import { ClassListResult } from './CreateProjectPage';
import { fieldStyle } from './fieldStyle';
import { splitEmails } from './projectForm';
import { Notice } from './ui';

type Project = Schemas['ProjectInstructorView'];
type Entry = Schemas['ClassListEntry'];
type AddResult = Schemas['AddStudentsResult'];

const PROFILE_KIND: Record<Entry['profileStatus'], StatusKind> = {
  complete: 'positive',
  incomplete: 'caution',
  none: 'neutral',
};

/**
 * Class list on the project page (REQ-31, REQ-38 – 40): who is on it, with account and profile
 * status, adding students (pasted or CSV) and removing one, until the teams are published.
 */
export function ClassListPanel({ project }: { project: Project }) {
  const { t } = useTranslation();
  const list = useClassList(project.id);
  const editable = project.state !== 'published';

  return (
    <section className="ek-form-section" aria-labelledby="class-list-title">
      <Stack gap="md">
        <Group justify="space-between" align="baseline" gap="xs">
          <Title order={2} size="h4" id="class-list-title">
            {t('projectPage.classList.title')}
          </Title>
          {/* No count before the list is in, or when it could not be loaded (part 3 review, 22). */}
          {list.isSuccess && (
            <Text size="sm" c="dimmed">
              {t('projectPage.classList.count', { count: project.counts.students })}
            </Text>
          )}
        </Group>

        {editable ? (
          <AddStudents project={project} />
        ) : (
          <Notice tone="info">
            <p>{t('projectPage.classList.published')}</p>
          </Notice>
        )}

        <QueryBoundary
          query={list}
          isEmpty={(entries) => entries.length === 0}
          emptyMessage={t('projectPage.classList.empty')}
        >
          {(entries) => <StudentTable project={project} entries={entries} editable={editable} />}
        </QueryBoundary>
      </Stack>
    </section>
  );
}

function useRefreshClassList(projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: classListKey(projectId), exact: true }),
      queryClient.invalidateQueries({ queryKey: projectKey(projectId), exact: true }),
      queryClient.invalidateQueries({ queryKey: projectsKey, exact: true }),
    ]);
}

interface AddOutcome {
  emails?: AddResult;
  csv?: AddResult;
}

/** Paste and CSV, as on Create Project; the server's {added, duplicates, invalid} is shown. */
function AddStudents({ project }: { project: Project }) {
  const { t } = useTranslation();
  const refresh = useRefreshClassList(project.id);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [empty, setEmpty] = useState(false);

  const add = useMutation({
    meta: { silent: true },
    mutationFn: async (): Promise<AddOutcome> => {
      const emails = splitEmails(text);
      const outcome: AddOutcome = {};
      try {
        if (emails.length > 0) outcome.emails = await addStudents(project.id, emails);
        if (file) outcome.csv = await uploadClassListCsv(project.id, file);
      } finally {
        await refresh();
      }
      return outcome;
    },
    onSuccess: (outcome) => {
      if (outcome.emails) setText('');
      if (outcome.csv) setFile(null);
    },
  });

  const submit = () => {
    const nothing = splitEmails(text).length === 0 && !file;
    setEmpty(nothing);
    if (!nothing) add.mutate();
  };

  return (
    <Stack gap="sm">
      {project.state === 'drafted' && (
        <Notice tone="caution">
          <p>{t('projectPage.classList.afterDraft')}</p>
        </Notice>
      )}
      <Textarea
        {...fieldStyle}
        label={t('projectPage.classList.add')}
        description={t('projectPage.classList.addHint')}
        rows={3}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        error={empty ? t('projectPage.classList.nothingToAdd') : undefined}
      />
      <FileInput
        {...fieldStyle}
        label={t('projectPage.classList.csv')}
        description={t('instructor.form.classList.csvHint')}
        accept=".csv,text/csv"
        clearable
        value={file}
        onChange={setFile}
        placeholder={t('instructor.form.classList.csvPlaceholder')}
      />
      <Group justify="flex-end">
        <Button kind="secondary" loading={add.isPending} onClick={submit}>
          {t('projectPage.classList.submit')}
        </Button>
      </Group>
      {add.isError && (
        <Notice tone="negative">
          <p>{errorMessage(add.error)}</p>
          {hasErrorCode(add.error, 'CSV_UNREADABLE') && (
            <p>{t('instructor.form.classList.csvHint')}</p>
          )}
        </Notice>
      )}
      {add.isSuccess && (
        <div role="status">
          <Stack gap="xs">
            {add.data.emails && <ClassListResult result={add.data.emails} />}
            {add.data.csv && <ClassListResult result={add.data.csv} />}
          </Stack>
        </div>
      )}
    </Stack>
  );
}

function StudentTable({
  project,
  entries,
  editable,
}: {
  project: Project;
  entries: Entry[];
  editable: boolean;
}) {
  const { t } = useTranslation();
  const refresh = useRefreshClassList(project.id);
  const [confirm, setConfirm] = useState<Entry | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);

  const remove = useMutation({
    meta: { silent: true },
    mutationFn: (entry: Entry) => removeStudent(project.id, entry.id),
    onSuccess: (_, entry) => {
      setConfirm(null);
      setRemoved(entry.email);
    },
    onSettled: () => refresh(),
  });

  return (
    <Stack gap="sm">
      {confirm && (
        <Notice
          tone="caution"
          title={t('projectPage.classList.confirmRemove.title', { email: confirm.email })}
        >
          <p>{t('projectPage.classList.confirmRemove.body')}</p>
          {remove.isError && <p>{errorMessage(remove.error)}</p>}
          <Group gap="sm">
            <Button
              size="sm"
              kind="danger"
              loading={remove.isPending}
              onClick={() => remove.mutate(confirm)}
            >
              {t('projectPage.classList.confirmRemove.submit')}
            </Button>
            <Button
              size="sm"
              kind="ghost"
              disabled={remove.isPending}
              onClick={() => {
                setConfirm(null);
                remove.reset();
              }}
            >
              {t('projectPage.classList.confirmRemove.cancel')}
            </Button>
          </Group>
        </Notice>
      )}
      {removed && !confirm && (
        <Notice tone="positive">
          <p>{t('projectPage.classList.removed', { email: removed })}</p>
        </Notice>
      )}

      <Table.ScrollContainer minWidth={560}>
        <Table verticalSpacing="xs" aria-label={t('projectPage.classList.table')}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('projectPage.classList.email')}</Table.Th>
              <Table.Th>{t('projectPage.classList.name')}</Table.Th>
              <Table.Th>{t('projectPage.classList.account')}</Table.Th>
              <Table.Th>{t('projectPage.classList.profile')}</Table.Th>
              {editable && (
                <Table.Th>
                  <VisuallyHidden>{t('projectPage.classList.actions')}</VisuallyHidden>
                </Table.Th>
              )}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {entries.map((entry) => (
              <Table.Tr key={entry.id}>
                <Table.Td>{entry.email}</Table.Td>
                <Table.Td>{entry.fullName ?? '—'}</Table.Td>
                <Table.Td>
                  {t(
                    entry.registered
                      ? 'projectPage.classList.registered'
                      : 'projectPage.classList.notRegistered',
                  )}
                </Table.Td>
                <Table.Td>
                  <StatusBadge
                    kind={PROFILE_KIND[entry.profileStatus]}
                    label={t(`projectPage.classList.profileStatus.${entry.profileStatus}`)}
                  />
                </Table.Td>
                {editable && (
                  <Table.Td>
                    <Button
                      size="compact-sm"
                      kind="ghost"
                      aria-label={t('projectPage.classList.removeLabel', { email: entry.email })}
                      onClick={() => {
                        remove.reset();
                        setRemoved(null);
                        setConfirm(entry);
                      }}
                    >
                      {t('projectPage.classList.remove')}
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}
