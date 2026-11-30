import { Loader } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { client, unwrap, type Schemas } from '../../api';
import { useMe } from '../../app/session';
import { Button, Card, CardFooter, CardHeader, CardSection, StatusBadge } from '../../components';
import { currentLanguage } from '../../i18n';
import { formatDateTime } from '../../i18n/format';
import { dayPart, firstName, longDate } from './greeting';
import './home.css';

type ProjectItem = Schemas['StudentProjectListItem'];

const studentProjectsKey = ['projects', 'student'] as const;

/** Student Home (Figma frame 06; REQ-6, REQ-13, REQ-32). */
export function HomePage() {
  const { t } = useTranslation();
  const me = useMe().data;
  const now = new Date();
  const projects = useQuery({
    queryKey: studentProjectsKey,
    queryFn: () => unwrap(client.GET('/projects')) as Promise<ProjectItem[]>,
    meta: { silent: true }, // this page shows its own error with Try again (USE-5)
  });

  return (
    <div className="ek-home">
      <header className="ek-home-greeting">
        <h1>
          {t(`student.home.greeting.${dayPart(now)}`, { name: firstName(me?.fullName ?? '') })}
        </h1>
        <p className="ek-home-muted">{longDate(now, currentLanguage())}</p>
      </header>

      {projects.isPending && (
        <p className="ek-home-muted" role="status">
          <Loader size="xs" mr="xs" />
          {t('student.home.projects.loading')}
        </p>
      )}

      {/* 13b: the list could not be loaded. */}
      {projects.isError && (
        <div className="ek-home-notice" data-tone="negative" role="alert">
          <p>{t('student.home.projects.failed')}</p>
          <Button
            kind="secondary"
            onClick={() => void projects.refetch()}
            loading={projects.isFetching}
          >
            {t('student.home.projects.retry')}
          </Button>
        </div>
      )}

      {projects.isSuccess && <Attention projects={projects.data} />}

      {projects.isSuccess && (
        <section aria-labelledby="ek-home-projects">
          <h2 id="ek-home-projects">{t('student.home.projects.title')}</h2>
          {projects.data.length === 0 ? (
            // 13a: no class list has this student's email yet.
            <p className="ek-home-empty">{t('student.home.projects.empty')}</p>
          ) : (
            <div className="ek-home-cards">
              {projects.data.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Only what the list can tell today: an incomplete profile before the lock (D25 items come with the project page). */
function Attention({ projects }: { projects: ProjectItem[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const items = projects.filter((p) => !p.profileComplete && p.state === 'open');
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="ek-home-attention">
      <h2 id="ek-home-attention">{t('student.home.attention.title')}</h2>
      <ul className="ek-home-attention">
        {items.map((p) => (
          <li key={p.id} className="ek-home-notice" data-tone="caution">
            <p>
              {t('student.home.attention.profileIncomplete', {
                project: p.title,
                date: formatDateTime(p.lockAt),
              })}
            </p>
            <Button kind="secondary" onClick={() => void navigate('/student/profile')}>
              {t('student.home.projects.completeProfile')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProjectCard({ project }: { project: ProjectItem }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canComplete = !project.profileComplete && project.state === 'open';
  // Published: the team page; otherwise Find Teammates (the student routes in the roadmap).
  const projectPath = `/student/projects/${project.id}/${project.teamsPublished ? 'team' : 'teammates'}`;
  return (
    <Card label={project.title}>
      <CardHeader eyebrow={project.courseName} title={project.title} />
      <CardSection>
        <p className="ek-home-muted">
          {t('student.home.projects.lock', { date: formatDateTime(project.lockAt) })}
        </p>
        <div className="ek-home-badges">
          {project.profileComplete ? (
            <StatusBadge kind="positive" label={t('student.home.status.profileComplete')} />
          ) : (
            <StatusBadge kind="caution" label={t('student.home.status.profileIncomplete')} />
          )}
          <RequestsBadge project={project} />
        </div>
      </CardSection>
      <CardFooter>
        {canComplete ? (
          <Button onClick={() => void navigate('/student/profile')}>
            {t('student.home.projects.completeProfile')}
          </Button>
        ) : (
          <Button onClick={() => void navigate(projectPath)}>
            {t('student.home.projects.open')}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function RequestsBadge({ project }: { project: ProjectItem }) {
  const { t } = useTranslation();
  if (project.teamsPublished) {
    return <StatusBadge kind="info" label={t('student.home.status.published')} />;
  }
  if (project.findTeammates === 'open') {
    return <StatusBadge kind="info" label={t('student.home.status.requestsOpen')} />;
  }
  if (project.findTeammates === 'off') {
    return <StatusBadge kind="neutral" label={t('student.home.status.requestsOff')} />;
  }
  return <StatusBadge kind="neutral" label={t('student.home.status.requestsClosed')} />;
}
