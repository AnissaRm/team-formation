import { useTranslation } from 'react-i18next';
import {
  ButtonLink,
  Card,
  CardFooter,
  CardHeader,
  CardSection,
  StatusBadge,
} from '../../components';
import { currentLanguage } from '../../i18n';
import { APP_TIME_ZONE, formatDateTime } from '../../i18n/format';
import type { StudentProjectItem as ProjectItem } from './projectsQuery';
import './home.css';

/**
 * One project on Home and on the Projects list (REQ-6, REQ-32). `status="line"` is the phone
 * layout of the Projects list: one pill. An incomplete profile comes first, before and after the
 * lock (D5); otherwise the requests or the publication, with the date the requests close.
 */
export function ProjectCard({
  project,
  publishedLabel,
  status = 'badges',
}: {
  project: ProjectItem;
  /** Text of the published pill; Home says "Published". */
  publishedLabel?: string;
  status?: 'badges' | 'line';
}) {
  const { t } = useTranslation();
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
          {(status === 'badges' || !project.profileComplete) && (
            <ProfileBadge complete={project.profileComplete} />
          )}
          {(status === 'badges' || project.profileComplete) && (
            <RequestsBadge
              project={project}
              publishedLabel={publishedLabel}
              withDate={status === 'line'}
            />
          )}
        </div>
      </CardSection>
      <CardFooter>
        {canComplete ? (
          <ButtonLink to="/student/profile">
            {t('student.home.projects.completeProfile')}
          </ButtonLink>
        ) : (
          <ButtonLink to={projectPath}>{t('student.home.projects.open')}</ButtonLink>
        )}
      </CardFooter>
    </Card>
  );
}

function ProfileBadge({ complete }: { complete: boolean }) {
  const { t } = useTranslation();
  return complete ? (
    <StatusBadge kind="positive" label={t('student.home.status.profileComplete')} />
  ) : (
    <StatusBadge kind="caution" label={t('student.home.status.profileIncomplete')} />
  );
}

function RequestsBadge({
  project,
  publishedLabel,
  withDate,
}: {
  project: ProjectItem;
  publishedLabel?: string;
  withDate: boolean;
}) {
  const { t } = useTranslation();
  if (project.teamsPublished) {
    return <StatusBadge kind="info" label={publishedLabel ?? t('student.home.status.published')} />;
  }
  if (project.findTeammates === 'open') {
    const label = withDate
      ? t('student.projects.requestsOpenUntil', { date: dayMonth(project.lockAt) })
      : t('student.home.status.requestsOpen');
    return <StatusBadge kind="info" label={label} />;
  }
  if (project.findTeammates === 'off') {
    return <StatusBadge kind="neutral" label={t('student.home.status.requestsOff')} />;
  }
  return <StatusBadge kind="neutral" label={t('student.home.status.requestsClosed')} />;
}

/** "24 Nov" in Istanbul time (D18); the lock line above it has the year and the time. */
function dayMonth(iso: string): string {
  return new Intl.DateTimeFormat(currentLanguage() === 'tr' ? 'tr-TR' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: APP_TIME_ZONE,
  }).format(new Date(iso));
}
