import { Skeleton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { client, errorMessage, hasErrorCode, unwrap, type Schemas } from '../../api';
import { Button, ButtonLink, StatusBadge, TeamCard, type TeamCardMember } from '../../components';
import { APP_TIME_ZONE } from '../../i18n/format';
import './myTeam.css';

const myTeamKey = (projectId: string) => ['projects', projectId, 'my-team'] as const;
const projectKey = (projectId: string) => ['projects', projectId, 'student-view'] as const;

/** "12 Dec" / "12 Ara", Istanbul time (D18). */
function dayMonth(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language === 'tr' ? 'tr-TR' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: APP_TIME_ZONE,
  }).format(new Date(iso));
}

/**
 * My Team (Figma frame 17; REQ-27 – 29; SRS 3.2 View Assigned Team). Only the Teammate fields
 * are passed on (REQ-28, SEC-3, SEC-4): anything else the API might send is never rendered.
 */
export function MyTeamPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const project = useQuery({
    queryKey: projectKey(id),
    queryFn: () =>
      unwrap(client.GET('/projects/{projectId}', { params: { path: { projectId: id } } })),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });
  const team = useQuery({
    queryKey: myTeamKey(id),
    queryFn: () =>
      unwrap(client.GET('/projects/{projectId}/my-team', { params: { path: { projectId: id } } })),
    meta: { silent: true },
    retry: false,
    staleTime: 0, // 3b: coming back to the page always shows the current team
  });

  // Not on this class list any more, or not a project of theirs (404).
  if (hasErrorCode(project.error, 'NOT_FOUND') || hasErrorCode(team.error, 'NOT_FOUND'))
    return <NotAvailable />;

  const published = team.data?.published ? team.data : null;
  const failed = project.isError ? project.error : team.isError ? team.error : null;

  return (
    <div className="ek-myteam">
      <Header project={project.data} team={published} />

      {failed ? (
        // 3a: the reason and Retry; the header keeps what it has.
        <div className="ek-myteam-notice" role="alert">
          <p>{errorMessage(failed)}</p>
          <Button
            kind="secondary"
            loading={project.isFetching || team.isFetching}
            onClick={() => {
              if (project.isError) void project.refetch();
              if (team.isError) void team.refetch();
            }}
          >
            {t('student.myTeam.retry')}
          </Button>
        </div>
      ) : team.isPending ? (
        <div className="ek-myteam-loading" role="status" aria-label={t('student.myTeam.loading')}>
          <Skeleton height={320} radius="lg" />
        </div>
      ) : published && published.teamNumber === null ? (
        // Published, but not placed on a team yet (#97): its own message, never "Team 0".
        <div className="ek-myteam-empty">
          <h2>{t('student.myTeam.unplaced')}</h2>
        </div>
      ) : published ? (
        <PublishedTeam team={published} />
      ) : (
        // 2a: not published yet: no team and no draft data (REQ-27).
        <div className="ek-myteam-empty">
          <h2>{t('student.myTeam.notPublished.title')}</h2>
          <p>{t('student.myTeam.notPublished.body')}</p>
        </div>
      )}
    </div>
  );
}

/** Course and title always; pill and facts only once the team is published and loaded. */
function Header({
  project,
  team,
}: {
  project: { title: string; courseName: string } | undefined;
  team: Schemas['MyTeam'] | null;
}) {
  const { t, i18n } = useTranslation();
  return (
    <header className="ek-myteam-header">
      <div className="ek-myteam-heading">
        {project ? (
          <>
            <p className="ek-myteam-eyebrow">{project.courseName}</p>
            <h1>{project.title}</h1>
          </>
        ) : (
          <>
            {/* The page's h1 until the project's title is here. */}
            <h1 className="ek-sr-only">{t('common.nav.myTeam')}</h1>
            <Skeleton height={14} width={80} />
            <Skeleton height={32} width={280} mt="xs" />
          </>
        )}
      </div>
      {team && (
        <>
          <StatusBadge kind="info" label={t('student.myTeam.status')} />
          <dl className="ek-myteam-facts" aria-label={t('student.myTeam.facts.label')}>
            {team.teamNumber !== null && (
              <div>
                <dt>{t('student.myTeam.facts.teamSize')}</dt>
                <dd>{team.members.length}</dd>
              </div>
            )}
            {team.publishedAt && (
              <div>
                <dt>{t('student.myTeam.facts.published')}</dt>
                <dd>{dayMonth(team.publishedAt, i18n.language)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </header>
  );
}

function PublishedTeam({ team }: { team: Schemas['MyTeam'] }) {
  const { t } = useTranslation();
  // The endpoint lists members in class-list order; the student ("You") comes first.
  const ordered = [...team.members.filter((m) => m.isMe), ...team.members.filter((m) => !m.isMe)];
  // Only the fields REQ-28 allows; the email of current teammates only (REQ-29).
  const members: TeamCardMember[] = ordered.map((m) => ({
    id: m.studentId ?? m.email,
    // No account yet (fullName null): the email in place of the name (Anissa, 9 Dec).
    name: m.fullName ?? m.email,
    isYou: m.isMe,
    role: m.roles.map((r) => r.name).join(', ') || undefined,
    skills: m.skills.map((s) => ({
      name: s.name,
      level: t(`components.studentCard.levels.${s.level}`),
    })),
    email: m.email,
    // Anissa, 9 Dec: neutral, never "profile incomplete" for students (REQ-28, SEC-3).
    note:
      m.skills.length === 0 && m.roles.length === 0
        ? t('student.myTeam.noSkillsOrRoles')
        : undefined,
  }));
  const emails = ordered.map((m) => m.email);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(emails.join(', '));
      notifications.show({ color: 'green', message: t('student.myTeam.copied') });
    } catch {
      // The app's error toast (src/app/queryClient.tsx): red, with the same title.
      notifications.show({
        color: 'red',
        title: t('errors.toast.title'),
        message: t('student.myTeam.copyFailed'),
      });
    }
  };

  return (
    <TeamCard
      number={team.teamNumber ?? 0}
      headingLevel={2}
      subtitle={t('student.myTeam.subtitle', { count: members.length })}
      action={
        <Button kind="secondary" onClick={() => void copy()}>
          {t('student.myTeam.copyEmails')}
        </Button>
      }
      members={members}
      sharedSlots={team.sharedSlots}
    />
  );
}

/** 404: removed from the class list, or not a project of theirs. */
export function NotAvailable() {
  const { t } = useTranslation();
  return (
    <div className="ek-myteam">
      <div className="ek-myteam-empty">
        <h1>{t('student.myTeam.notAvailable.title')}</h1>
        <p>{t('student.myTeam.notAvailable.body')}</p>
        <ButtonLink to="/student">{t('student.myTeam.notAvailable.back')}</ButtonLink>
      </div>
    </div>
  );
}
