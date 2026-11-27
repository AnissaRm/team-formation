import { Alert, Group, SimpleGrid, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import {
  Card,
  CardFooter,
  CardHeader,
  CardSection,
  StatusBadge,
  type StatusKind,
} from '../../components';
import { formatDateTime } from '../../i18n/format';
import { useInstructorProjects } from './api';
import { ButtonLink } from './ButtonLink';
import './instructor.css';

type Project = Schemas['InstructorProjectListItem'];
type State = Schemas['ProjectState'];

const STATE_KIND: Record<State, StatusKind> = {
  open: 'info',
  locked: 'caution',
  generating: 'info',
  drafted: 'caution',
  published: 'positive',
};

/** The one next step per project state, and the screen that does it. */
function nextAction(project: Project): { key: string; to: string } {
  const page = `/instructor/projects/${project.id}`;
  if (project.state === 'open' && project.studentCount === 0)
    return { key: 'addClassList', to: page };
  if (project.state === 'open') return { key: 'waitForLock', to: page };
  if (project.state === 'locked') return { key: 'generate', to: `${page}/teams` };
  if (project.state === 'generating') return { key: 'generating', to: `${page}/teams` };
  if (project.state === 'drafted') return { key: 'review', to: `${page}/teams` };
  return { key: 'published', to: `${page}/teams` };
}

/** Instructor dashboard: my projects with their state and next action (REQ-30 – 37 entry point). */
export function DashboardPage() {
  const { t } = useTranslation();
  const projects = useInstructorProjects();

  const createButton = (
    <ButtonLink to="/instructor/projects/new">{t('instructor.dashboard.create')}</ButtonLink>
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <div>
          <Title order={1} size="h2">
            {t('instructor.dashboard.title')}
          </Title>
          <Text c="dimmed">{t('instructor.dashboard.intro')}</Text>
        </div>
        {createButton}
      </Group>

      <QueryBoundary query={projects}>
        {(list) =>
          list.length === 0 ? (
            <Alert color="gray" variant="light" title={t('instructor.dashboard.empty.title')}>
              {t('instructor.dashboard.empty.body')}
            </Alert>
          ) : (
            <SimpleGrid
              cols={{ base: 1, md: 2 }}
              spacing="md"
              component="ul"
              className="ek-plain-list"
            >
              {list.map((project) => (
                <li key={project.id}>
                  <ProjectCard project={project} />
                </li>
              ))}
            </SimpleGrid>
          )
        }
      </QueryBoundary>
    </Stack>
  );
}

function ProjectCard({ project }: { project: Project }) {
  const { t } = useTranslation();
  const action = nextAction(project);
  return (
    <Card label={project.title}>
      <CardHeader
        eyebrow={project.courseName}
        title={project.title}
        trailing={
          <StatusBadge
            kind={STATE_KIND[project.state]}
            label={t(`instructor.state.${project.state}`)}
          />
        }
      />
      <CardSection label={t('instructor.dashboard.lockAt')}>
        <Text size="sm">{formatDateTime(project.lockAt)}</Text>
      </CardSection>
      <CardSection label={t('instructor.dashboard.students')}>
        <Text size="sm">
          {t('instructor.dashboard.studentCount', { count: project.studentCount })}
        </Text>
      </CardSection>
      <CardSection label={t('instructor.dashboard.next')}>
        <Text size="sm">{t(`instructor.dashboard.actions.${action.key}.hint`)}</Text>
      </CardSection>
      <CardFooter>
        <ButtonLink to={action.to} kind="secondary" size="sm">
          {t(`instructor.dashboard.actions.${action.key}.label`)}
          <VisuallyHidden>: {project.title}</VisuallyHidden>
        </ButtonLink>
      </CardFooter>
    </Card>
  );
}
