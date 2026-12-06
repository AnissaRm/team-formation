import { Group, SimpleGrid, Stack, Text, VisuallyHidden } from '@mantine/core';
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
import { useInstructorProjects } from './api';
import { ButtonLink } from './ButtonLink';
import { lockLine } from './lockLine';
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

      <QueryBoundary query={projects}>
        {(list) =>
          list.length === 0 ? (
            <div className="ek-empty">
              <p>
                <strong>{t('instructor.dashboard.empty.title')}</strong>
              </p>
              <p>{t('instructor.dashboard.empty.body')}</p>
            </div>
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
