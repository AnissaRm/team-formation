import { Loader } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useMe } from '../../app/session';
import { Button, ButtonLink } from '../../components';
import { currentLanguage } from '../../i18n';
import { formatDateTime } from '../../i18n/format';
import { dayPart, firstName, longDate } from './greeting';
import { ProjectCard } from './ProjectCard';
import { useStudentProjects, type StudentProjectItem as ProjectItem } from './projectsQuery';
import './home.css';

/** Student Home (Figma frame 06; REQ-6, REQ-13, REQ-32). */
export function HomePage() {
  const { t } = useTranslation();
  const me = useMe().data;
  const now = new Date();
  const projects = useStudentProjects();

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
            <ButtonLink to="/student/profile" kind="secondary">
              {t('student.home.projects.completeProfile')}
            </ButtonLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
