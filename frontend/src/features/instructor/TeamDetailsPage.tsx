import { Anchor, Avatar, Group, Skeleton, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { errorMessage, isApiError, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { NotFoundPage } from '../../app/pages/NotFoundPage';
import { Button, Card, CardHeader, CardSection, StatusBadge, initialsOf } from '../../components';
import { currentLanguage } from '../../i18n';
import { useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import { explanationLines, type ExplanationLine } from './explanation';
import { asItems, statusCounts, useTeamExplanation } from './teamDetails';
import { TeamExplanationList } from './TeamExplanationList';
import { TeamsHeader } from './TeamsPage';
import { useTeams } from './teams';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];
type Explanation = Schemas['TeamExplanation'];

/**
 * Team details (Figma frame 26; SRS 3.2 Explanation & Gap Analysis, REQ-55 – 57): each criterion
 * on its own row with the reason, the members as profiled at the lock, no combined score.
 */
export function TeamDetailsPage() {
  const { id = '', teamId = '' } = useParams();
  const project = useInstructorProject(id);
  return (
    <QueryBoundary query={project}>
      {(data) => <TeamDetailsView key={teamId} project={data} teamId={teamId} />}
    </QueryBoundary>
  );
}

function TeamDetailsView({ project, teamId }: { project: Project; teamId: string }) {
  const { t } = useTranslation();
  const teams = useTeams(project.id);
  const explanation = useTeamExplanation(project.id, teamId);
  const base = `/instructor/projects/${project.id}`;

  if (explanation.isError && isApiError(explanation.error) && explanation.error.status === 404)
    return <NotFoundPage />;

  const lines = explanation.data
    ? explanationLines(asItems(explanation.data.items), explanation.data.evaluation, t)
    : [];
  const ordered = [...(teams.data?.teams ?? [])].sort((a, b) => a.number - b.number);
  const index = ordered.findIndex((team) => team.id === teamId);
  const prev = index > 0 ? ordered[index - 1] : undefined;
  const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined;
  const published = teams.data?.kind === 'published';
  const generating = project.state === 'generating';
  const number = explanation.data?.teamNumber ?? (index >= 0 ? ordered[index].number : null);

  return (
    <Stack gap="lg" maw={1100}>
      <TeamsHeader project={project} configuration={teams.data} />
      <Anchor component={Link} to={`${base}/teams`} size="sm">
        ← {t('teamsPage.title')}
      </Anchor>

      <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
        <div>
          <Title order={2} size="h3">
            {number !== null
              ? t('components.team.title', { number })
              : t('teamsPage.teamDetails.title')}
          </Title>
          {/* Part 3 review (26): no summary while loading or after an error. */}
          {explanation.isSuccess && <Summary lines={lines} />}
        </div>
        <Group gap="sm">
          <TeamStep
            to={prev && `${base}/teams/${prev.id}`}
            label={t('teamsPage.teamDetails.previous')}
          >
            ‹
          </TeamStep>
          <TeamStep to={next && `${base}/teams/${next.id}`} label={t('teamsPage.teamDetails.next')}>
            ›
          </TeamStep>
          {!generating && (
            // Frame 27: the draft's "Edit teams", or "Modify teams" once published.
            <ButtonLink to={`${base}/teams/modify`} kind="secondary">
              {t(published ? 'teamsPage.actions.modify' : 'teamsPage.actions.edit')}
            </ButtonLink>
          )}
        </Group>
      </Group>

      {explanation.isPending ? (
        <DetailsSkeleton />
      ) : explanation.isError ? (
        <Notice tone="negative">
          <p>{errorMessage(explanation.error)}</p>
          <Group>
            <Button size="compact-sm" kind="secondary" onClick={() => void explanation.refetch()}>
              {t('common.status.retry')}
            </Button>
          </Group>
        </Notice>
      ) : (
        <Details explanation={explanation.data} lines={lines} />
      )}
    </Stack>
  );
}

function Summary({ lines }: { lines: readonly ExplanationLine[] }) {
  const { t } = useTranslation();
  const { met, weak, notMet } = statusCounts(lines);
  const parts = [
    t('teamsPage.teamDetails.summary.met', { count: met }),
    ...(weak > 0 ? [t('teamsPage.teamDetails.summary.weak', { count: weak })] : []),
    ...(notMet > 0 ? [t('teamsPage.teamDetails.summary.notMet', { count: notMet })] : []),
  ];
  return (
    <Text size="sm" c="dimmed">
      {parts.join(' · ')}
    </Text>
  );
}

/** Previous / next team; a plain disabled button at either end. */
function TeamStep({ to, label, children }: { to?: string; label: string; children: string }) {
  if (!to)
    return (
      <Button kind="secondary" disabled aria-label={label}>
        {children}
      </Button>
    );
  return (
    <ButtonLink to={to} kind="secondary" aria-label={label}>
      {children}
    </ButtonLink>
  );
}

function Details({
  explanation,
  lines,
}: {
  explanation: Explanation;
  lines: readonly ExplanationLine[];
}) {
  const { t } = useTranslation();
  const criteria = lines.filter((l) => l.status);
  const allMet =
    criteria.length > 0 && criteria.every((l) => l.status === 'covered' || l.status === 'met');
  // 4a: a skill or role the evaluation no longer names; the analysis is shown, but incomplete.
  const partial = lines.some(
    (l) =>
      l.label.includes(t('explanation.unknownSkill')) ||
      l.label.includes(t('explanation.unknownRole')),
  );

  return (
    <Stack gap="md">
      {partial && (
        <Notice tone="caution">
          <p>{t('teamsPage.teamDetails.partial')}</p>
        </Notice>
      )}
      {allMet && (
        <Notice tone="positive">
          <p>{t('teamsPage.teamDetails.allMet')}</p>
        </Notice>
      )}
      <div className="ek-details-grid">
        <Card label={t('teamsPage.teamDetails.criteria')}>
          <CardHeader title={t('teamsPage.teamDetails.criteria')} />
          <TeamExplanationList
            items={asItems(explanation.items)}
            evaluation={explanation.evaluation}
          />
        </Card>
        <Members members={explanation.members} />
      </div>
    </Stack>
  );
}

function Members({ members }: { members: Explanation['members'] }) {
  const { t } = useTranslation();
  const language = currentLanguage();
  return (
    <Card label={t('components.team.members')}>
      <CardHeader
        title={t('components.team.members')}
        trailing={<span className="ek-team-meta">{t('teamsPage.teamDetails.atLock')}</span>}
      />
      <CardSection>
        <ul className="ek-team-members">
          {members.map((m) => {
            const name = m.fullName ?? t('teamsPage.teamDetails.noName');
            const details = [
              m.roles.map((r) => r.name).join(', '),
              m.skills.map((s) => s.name).join(', '),
              m.hasExperience ? t('components.team.experienced') : '',
            ].filter(Boolean);
            return (
              <li key={m.entryId} className="ek-team-member">
                <Avatar radius="xl" size="md" aria-hidden="true">
                  {initialsOf(name, language)}
                </Avatar>
                <div className="ek-team-member-text">
                  <p className="ek-team-member-name">{name}</p>
                  {m.profileIncomplete ? (
                    <span className="ek-team-incomplete">
                      <VisuallyHidden>:</VisuallyHidden>{' '}
                      <StatusBadge kind="caution" label={t('components.team.incomplete')} />
                      <span className="ek-team-meta">{t('components.team.noProfile')}</span>
                    </span>
                  ) : (
                    details.length > 0 && <p className="ek-team-meta">{details.join(' · ')}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardSection>
    </Card>
  );
}

/** Part 3 review (26): the skeleton follows the criteria and members layout. */
function DetailsSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="ek-details-grid" role="status" aria-label={t('common.status.loading')}>
      {[4, 4].map((rows, card) => (
        <div key={card} className="ek-card" aria-hidden="true">
          <div className="ek-card-header">
            <Skeleton height={18} width="40%" />
          </div>
          <div className="ek-card-section">
            <Stack gap="md">
              {Array.from({ length: rows }, (_, i) => (
                <Group key={i} gap="sm" wrap="nowrap">
                  {card === 1 && <Skeleton height={36} circle />}
                  <Stack gap={6} style={{ flex: 1 }}>
                    <Skeleton height={12} width="60%" />
                    <Skeleton height={10} width="85%" />
                  </Stack>
                </Group>
              ))}
            </Stack>
          </div>
        </div>
      ))}
    </div>
  );
}
