import { Group, SimpleGrid, Skeleton, Stack, Text, VisuallyHidden } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { errorMessage, type Schemas } from '../../api';
import {
  Button,
  Card,
  CardFooter,
  CardHeader,
  CardSection,
  StatusBadge,
  type StatusKind,
} from '../../components';
import { useInstructorProjects } from './api';
import { ButtonLink } from './ButtonLink';
import { lockLine } from './lockLine';
import { Notice } from './ui';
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
  // Generate Teams and its progress live on the project page.
  if (project.state === 'locked') return { key: 'generate', to: page };
  if (project.state === 'generating') return { key: 'generating', to: page };
  if (project.state === 'drafted') return { key: 'review', to: `${page}/teams` };
  return { key: 'published', to: `${page}/teams` };
}

/** Instructor dashboard: my projects with their state and next action (REQ-30 – 37 entry point). */
export function DashboardPage() {
  return <ProjectsList />;
}

/**
 * The sidebar's "Projects" page (Figma frame 19): the same list as Home until Home gets its own
 * content (D14), so the group label has a page and an empty list has its own state (#122 note).
 */
export function ProjectsPage() {
  return <ProjectsList />;
}

/** Title, active count, New project, then loading, error, empty or the cards (frame 19, USE-5). */
function ProjectsList() {
  const { t } = useTranslation();
  const projects = useInstructorProjects();

  const active = projects.data?.filter((p) => p.state !== 'published').length;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <div className="ek-dash-title">
          <h1>{t('instructor.dashboard.title')}</h1>
          {active !== undefined && (
            <span className="ek-dash-count">
              {t('instructor.dashboard.active', { count: active })}
            </span>
          )}
        </div>
        <ButtonLink to="/instructor/projects/new">{t('instructor.dashboard.create')}</ButtonLink>
      </Group>

      {projects.isPending && (
        <SimpleGrid
          cols={{ base: 1, md: 2 }}
          spacing="md"
          role="status"
          aria-label={t('common.status.loading')}
        >
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={200} radius="lg" />
          ))}
        </SimpleGrid>
      )}

      {projects.isError && (
        <Notice tone="negative">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <p>{errorMessage(projects.error)}</p>
            <Button
              kind="secondary"
              size="compact-sm"
              loading={projects.isFetching}
              onClick={() => void projects.refetch()}
            >
              {t('common.status.retry')}
            </Button>
          </Group>
        </Notice>
      )}

      {projects.isSuccess &&
        (projects.data.length === 0 ? (
          <div className="ek-empty">
            <p>
              <strong>{t('instructor.dashboard.empty.title')}</strong>
            </p>
            <p>{t('instructor.dashboard.empty.body')}</p>
            <ButtonLink to="/instructor/projects/new" size="sm">
              {t('instructor.dashboard.create')}
            </ButtonLink>
          </div>
        ) : (
          <SimpleGrid
            cols={{ base: 1, md: 2 }}
            spacing="md"
            component="ul"
            className="ek-plain-list"
          >
            {projects.data.map((project) => (
              <li key={project.id}>
                <ProjectCard project={project} />
              </li>
            ))}
          </SimpleGrid>
        ))}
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
      <CardSection>
        <p className="ek-dash-lock">{lockLine(project.lockAt, t)}</p>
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
