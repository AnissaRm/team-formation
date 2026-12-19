import { Anchor, Group, Skeleton, Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { errorMessage, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import {
  AvailabilityGrid,
  Button,
  StatusBadge,
  initialsOf,
  type StatusKind,
} from '../../components';
import { currentLanguage } from '../../i18n';
import { formatDateTime } from '../../i18n/format';
import { useClassList, useInstructorProject, useStudentFullProfile } from './api';
import { ButtonLink } from './ButtonLink';
import { ProjectHeader } from './ProjectPage';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';
import './studentsPage.css';

type Project = Schemas['ProjectInstructorView'];
type Entry = Schemas['ClassListEntry'];
type FullProfile = Schemas['StudentFullProfile'];

const PROFILE_KIND: Record<Entry['profileStatus'], StatusKind> = {
  complete: 'positive',
  incomplete: 'caution',
  none: 'neutral',
};

const studentsPath = (projectId: string) => `/instructor/projects/${projectId}/students`;

/** Students of one project (Figma frame 22): who is on the class list, and each one's profile. */
export function StudentsPage() {
  const { id = '' } = useParams();
  const project = useInstructorProject(id);
  return <QueryBoundary query={project}>{(data) => <StudentsView project={data} />}</QueryBoundary>;
}

function StudentsView({ project }: { project: Project }) {
  const { t } = useTranslation();
  const list = useClassList(project.id);
  const editable = project.state !== 'published';

  return (
    <Stack gap="lg" maw={1100}>
      <ProjectHeader project={project} />
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <div>
          <Title order={2} size="h3">
            {t('studentsPage.title')}
          </Title>
          {/* No count before the list is in, or when it could not be loaded. */}
          {list.isSuccess && (
            <Text size="sm" c="dimmed">
              {t('studentsPage.count', { count: list.data.length })}
            </Text>
          )}
        </div>
        {/* Adding and removing stay on the project page's class list (REQ-31, REQ-38). */}
        {editable && (
          <ButtonLink to={`/instructor/projects/${project.id}`} kind="secondary">
            {t('studentsPage.add')}
          </ButtonLink>
        )}
      </Group>

      {list.isPending && (
        <div className="ek-students" role="status" aria-label={t('common.status.loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={64} radius="lg" />
          ))}
        </div>
      )}
      {list.isError && (
        <Notice tone="negative">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <p>{errorMessage(list.error)}</p>
            <Button
              kind="secondary"
              size="compact-sm"
              loading={list.isFetching}
              onClick={() => void list.refetch()}
            >
              {t('common.status.retry')}
            </Button>
          </Group>
        </Notice>
      )}
      {list.isSuccess &&
        (list.data.length === 0 ? (
          <div className="ek-empty">
            <p>{t('studentsPage.empty')}</p>
          </div>
        ) : (
          <ul className="ek-students ek-plain-list" aria-label={t('studentsPage.title')}>
            {list.data.map((entry) => (
              <StudentRow key={entry.id} project={project} entry={entry} />
            ))}
          </ul>
        ))}
    </Stack>
  );
}

function StudentRow({ project, entry }: { project: Project; entry: Entry }) {
  const { t } = useTranslation();
  const name = entry.fullName ?? entry.email;
  return (
    <li className="ek-panel ek-student-row">
      <span className="ek-student-avatar" aria-hidden="true">
        {initialsOf(name, currentLanguage())}
      </span>
      <div className="ek-student-who">
        <p className="ek-student-name">{name}</p>
        <p className="ek-student-meta">
          {entry.fullName ? `${entry.email} · ` : ''}
          {t(
            entry.registered
              ? 'projectPage.classList.registered'
              : 'projectPage.classList.notRegistered',
          )}
        </p>
      </div>
      <StatusBadge
        kind={PROFILE_KIND[entry.profileStatus]}
        label={t(`projectPage.classList.profileStatus.${entry.profileStatus}`)}
      />
      <ButtonLink
        to={`${studentsPath(project.id)}/${entry.id}`}
        kind="ghost"
        size="sm"
        aria-label={t('studentsPage.viewProfileOf', { name })}
      >
        {t('studentsPage.viewProfile')}
      </ButtonLink>
    </li>
  );
}

/**
 * One student's full profile for the instructor (SEC-3): skills with levels, roles, experience,
 * working preferences (only instructors see them, D21) and free hours. After the lock date it is
 * the snapshot team generation uses (REQ-12); before it, the live profile.
 */
export function StudentProfilePage() {
  const { id = '', entryId = '' } = useParams();
  const project = useInstructorProject(id);
  return (
    <QueryBoundary query={project}>
      {(data) => <ProfileView project={data} entryId={entryId} />}
    </QueryBoundary>
  );
}

function ProfileView({ project, entryId }: { project: Project; entryId: string }) {
  const { t } = useTranslation();
  const profile = useStudentFullProfile(project.id, entryId);
  return (
    <Stack gap="lg" maw={1100}>
      <ProjectHeader project={project} />
      <Anchor component={Link} to={studentsPath(project.id)} size="sm" className="ek-back-link">
        ← {t('studentsPage.title')}
      </Anchor>
      <QueryBoundary query={profile}>
        {(data) => <FullProfileView profile={data} project={project} />}
      </QueryBoundary>
    </Stack>
  );
}

function FullProfileView({ profile, project }: { profile: FullProfile; project: Project }) {
  const { t } = useTranslation();
  const name = profile.fullName ?? profile.email;
  let source: string;
  if (profile.source === 'snapshot')
    source = profile.savedAt
      ? t('studentsPage.profile.snapshot', { saved: formatDateTime(profile.savedAt) })
      : t('studentsPage.profile.snapshotNoDate');
  else if (profile.source === 'live')
    source = t('studentsPage.profile.live', { lock: formatDateTime(project.lockAt) });
  else source = t('studentsPage.profile.none');

  return (
    <section className="ek-panel ek-student-profile" aria-labelledby="student-profile-title">
      <header className="ek-student-profile-head">
        <Group gap="sm" align="center" wrap="wrap">
          <Title order={2} size="h3" id="student-profile-title">
            {name}
          </Title>
          {profile.source !== 'none' && (
            <StatusBadge
              kind={profile.isComplete ? 'positive' : 'caution'}
              label={t(
                profile.isComplete
                  ? 'projectPage.classList.profileStatus.complete'
                  : 'projectPage.classList.profileStatus.incomplete',
              )}
            />
          )}
        </Group>
        {profile.fullName && <p className="ek-student-meta">{profile.email}</p>}
        <p className="ek-student-meta">{source}</p>
      </header>

      {profile.source !== 'none' && (
        <dl className="ek-student-facts">
          <div>
            <dt>{t('studentsPage.profile.skills')}</dt>
            <dd>
              {profile.skills.length === 0 ? (
                t('studentsPage.profile.notGiven')
              ) : (
                <ul className="ek-plain-list">
                  {profile.skills.map((s) => (
                    <li key={s.skillId}>
                      {s.name} · {t(`student.profile.levels.${s.level}`)}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          <div>
            <dt>{t('studentsPage.profile.roles')}</dt>
            <dd>
              {profile.roles.length === 0
                ? t('studentsPage.profile.notGiven')
                : profile.roles.map((r) => r.name).join(', ')}
            </dd>
          </div>
          <div>
            <dt>{t('studentsPage.profile.experience')}</dt>
            <dd>
              {profile.hasExperience === null
                ? t('studentsPage.profile.notGiven')
                : t(
                    profile.hasExperience
                      ? 'student.profile.experience.yes'
                      : 'student.profile.experience.no',
                  )}
            </dd>
          </div>
          <div>
            <dt>{t('studentsPage.profile.preferences')}</dt>
            <dd className="ek-student-preferences">
              {profile.workingPreferences?.trim() || t('studentsPage.profile.notGiven')}
            </dd>
          </div>
        </dl>
      )}

      {profile.source !== 'none' && (
        <div className="ek-student-hours">
          <p className="ek-student-facts-title">{t('studentsPage.profile.hours')}</p>
          <AvailabilityGrid
            value={profile.slots}
            readOnly
            label={t('studentsPage.profile.hoursOf', { name })}
            totalLabel={(count) => t('student.profile.slots.total', { count })}
          />
        </div>
      )}
    </section>
  );
}
