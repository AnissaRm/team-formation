import { Skeleton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../api';
import { Button } from '../../components';
import { ProjectCard } from './ProjectCard';
import { useStudentProjects } from './projectsQuery';
import './home.css';

/** Every project whose class list has this student (REQ-6, REQ-32). */
export function ProjectsPage() {
  const { t } = useTranslation();
  const projects = useStudentProjects();
  // The shell's phone breakpoint (D36): one status line per card.
  const phone = useMediaQuery('(max-width: 47.99em)', undefined, {
    getInitialValueInEffect: false,
  });

  return (
    <div className="ek-home">
      <header className="ek-home-greeting">
        <h1>{t('student.projects.title')}</h1>
        <p className="ek-home-muted">{t('student.projects.subtitle')}</p>
      </header>

      {projects.isPending && (
        <div
          className="ek-home-cards"
          role="status"
          aria-label={t('student.home.projects.loading')}
        >
          <Skeleton height={210} radius="lg" />
          <Skeleton height={210} radius="lg" />
        </div>
      )}

      {projects.isError && (
        <div className="ek-home-notice" data-tone="negative" role="alert">
          <p>{errorMessage(projects.error)}</p>
          <Button
            kind="secondary"
            onClick={() => void projects.refetch()}
            loading={projects.isFetching}
          >
            {t('student.home.projects.retry')}
          </Button>
        </div>
      )}

      {projects.isSuccess &&
        (projects.data.length === 0 ? (
          <p className="ek-home-empty">{t('student.home.projects.empty')}</p>
        ) : (
          <div className="ek-home-cards">
            {projects.data.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                publishedLabel={t('student.projects.teamPublished')}
                status={phone ? 'line' : 'badges'}
              />
            ))}
          </div>
        ))}
    </div>
  );
}
