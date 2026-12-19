import {
  Anchor,
  Center,
  Group,
  Loader,
  Stack,
  Table,
  Text,
  Title,
  VisuallyHidden,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { errorMessage, hasErrorCode, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import {
  Button,
  StatusBadge,
  initialsOf,
  type CriterionStatus,
  type StatusKind,
} from '../../components';
import { currentLanguage } from '../../i18n';
import { formatDateTime } from '../../i18n/format';
import { useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import { generationPolling } from './generation';
import {
  teamsKey,
  metStatus,
  rowTone,
  noHoursMinimum,
  shortNames,
  sizeRange,
  skillsStatus,
  hasSkillCounts,
  useTeams,
  type Configuration,
  type Team,
  linkedScreens,
} from './teams';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];

/** Sent by Approve & Publish after a successful publication. */
export interface TeamsPageState {
  published?: boolean;
  /** Compare: the option that became the draft ("Option A"). */
  replacedBy?: string;
  /** D32: published, but the "teams published" notifications could not be sent. */
  notificationFailed?: boolean;
}

const KIND: Record<CriterionStatus, StatusKind> = {
  covered: 'positive',
  met: 'positive',
  weak: 'caution',
  missing: 'negative',
  notMet: 'negative',
};

/**
 * Teams, draft (Figma frame 23; SRS 3.2 Generate Teams steps 10 – 11, REQ-45, 47, 50): summary
 * per criterion and one row per team with the status of each criterion, never a combined score.
 */
export function TeamsPage() {
  const { id = '' } = useParams();
  // Polled while a run is going, so the actions come back when it ends (part 3 review, frame 23).
  const project = useInstructorProject(id, generationPolling.intervalMs);
  return <QueryBoundary query={project}>{(data) => <TeamsView project={data} />}</QueryBoundary>;
}

function TeamsView({ project }: { project: Project }) {
  const { t } = useTranslation();
  const teams = useTeams(project.id);
  const projectPath = `/instructor/projects/${project.id}`;
  const navState = useLocation().state as TeamsPageState | null;
  const justPublished = navState?.published === true;
  const notNotified = justPublished && navState?.notificationFailed === true;
  const generating = project.state === 'generating';

  // A run that ends while this page is open replaces the draft: show the new one.
  const queryClient = useQueryClient();
  const wasGenerating = useRef(generating);
  useEffect(() => {
    if (wasGenerating.current && !generating)
      void queryClient.invalidateQueries({ queryKey: teamsKey(project.id), exact: true });
    wasGenerating.current = generating;
  }, [generating, project.id, queryClient]);

  let body;
  if (teams.isPending) {
    body = (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  } else if (teams.isError && hasErrorCode(teams.error, 'NO_DRAFT')) {
    body = (
      <div className="ek-empty">
        <p>
          <strong>{t('teamsPage.noDraft.title')}</strong>
        </p>
        <p>{t(generating ? 'teamsPage.noDraft.generating' : 'teamsPage.noDraft.body')}</p>
        <ButtonLink to={projectPath}>{t('teamsPage.noDraft.action')}</ButtonLink>
      </div>
    );
  } else if (teams.isError) {
    body = (
      <Notice tone="negative">
        <p>{errorMessage(teams.error)}</p>
        <Group>
          <Button size="compact-sm" kind="secondary" onClick={() => void teams.refetch()}>
            {t('common.status.retry')}
          </Button>
        </Group>
      </Notice>
    );
  } else {
    body = (
      <ConfigurationView project={project} configuration={teams.data} generating={generating} />
    );
  }

  return (
    <Stack gap="lg" maw={1100}>
      <Anchor component={Link} to={projectPath} size="sm" className="ek-back-link">
        ← {project.title}
      </Anchor>
      <TeamsHeader project={project} configuration={teams.data} />
      {navState?.replacedBy && (
        <Notice tone="positive">
          <p>{t('teamsPage.replacedNotice', { label: navState.replacedBy })}</p>
        </Notice>
      )}
      {notNotified ? (
        <Notice tone="caution" title={t('teamsPage.publishedNotNotified.title')}>
          <p>{t('teamsPage.publishedNotNotified.body')}</p>
        </Notice>
      ) : (
        justPublished && (
          <Notice tone="positive">
            <p>{t('teamsPage.publishedNotice')}</p>
          </Notice>
        )
      )}
      {body}
    </Stack>
  );
}

export function TeamsHeader({
  project,
  configuration,
}: {
  project: Project;
  configuration: Configuration | undefined;
}) {
  const { t } = useTranslation();
  const range = configuration ? sizeRange(configuration.teams) : null;
  const published = configuration?.kind === 'published';
  return (
    <header className="ek-project-header">
      <div className="ek-project-heading">
        <span className="ek-card-eyebrow">{project.courseName}</span>
        <Group gap="sm" align="center" wrap="wrap">
          <h1 className="ek-project-title">{project.title}</h1>
          {configuration && (
            <StatusBadge
              kind={published ? 'positive' : 'caution'}
              label={t(published ? 'teamsPage.badge.published' : 'teamsPage.badge.draft')}
            />
          )}
        </Group>
      </div>
      <dl className="ek-project-stats" aria-label={t('projectPage.stats.label')}>
        <div>
          <dt>{t('projectPage.stats.students')}</dt>
          <dd>{project.counts.students}</dd>
        </div>
        {configuration && range && (
          <div>
            <dt>{t('teamsPage.stats.teams')}</dt>
            <dd>
              {t(
                range.min === range.max
                  ? 'teamsPage.stats.teamsOf'
                  : 'teamsPage.stats.teamsOfRange',
                {
                  count: configuration.teams.length,
                  min: range.min,
                  max: range.max,
                },
              )}
            </dd>
          </div>
        )}
        {configuration && (
          <div>
            <dt>{t(published ? 'teamsPage.stats.published' : 'teamsPage.stats.draft')}</dt>
            <dd>
              {formatDateTime(
                published && project.publishedAt ? project.publishedAt : configuration.createdAt,
              )}
            </dd>
          </div>
        )}
      </dl>
    </header>
  );
}

function ConfigurationView({
  project,
  configuration,
  generating,
}: {
  project: Project;
  configuration: Configuration;
  /** A run is going: the draft is about to be replaced, so nothing can be started from it. */
  generating: boolean;
}) {
  const { t } = useTranslation();
  const base = `/instructor/projects/${project.id}`;
  const published = configuration.kind === 'published';
  const { teams, summary, unplacedEntries } = configuration;
  const showExperience = summary.experience !== null;
  const showRoles = summary.preferredRoles !== null;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
        <div>
          <Title order={2} size="h3">
            {t('teamsPage.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t(published ? 'teamsPage.subtitlePublished' : 'teamsPage.subtitleDraft')}
          </Text>
        </div>
        {!published && (
          <Group gap="sm">
            {linkedScreens.compare && (
              <ActionLink to={`${base}/teams/compare`} kind="secondary" disabled={generating}>
                {t('teamsPage.actions.compare')}
              </ActionLink>
            )}
            <ActionLink to={base} kind="secondary" disabled={generating}>
              {t('teamsPage.actions.regenerate')}
            </ActionLink>
            <ActionLink to={`${base}/teams/publish`} disabled={generating}>
              {t('teamsPage.actions.publish')}
            </ActionLink>
          </Group>
        )}
      </Group>

      {/* USE-5: the disabled actions say why, and when they come back. */}
      {generating && (
        <Notice tone="info">
          <p>{t('teamsPage.generating')}</p>
        </Notice>
      )}

      {/* REQ-63: a student added after generation is in no team, which blocks publishing. */}
      {unplacedEntries.length > 0 && (
        <Notice tone="negative">
          <p>
            <strong>{t('teamsPage.unplaced.title')}</strong>{' '}
            {t('teamsPage.unplaced.body', {
              count: unplacedEntries.length,
              names: unplacedEntries.map((m) => m.fullName ?? m.email).join(', '),
            })}
          </p>
          {linkedScreens.modify && !generating && (
            <Group>
              <ButtonLink to={`${base}/teams/modify`} kind="secondary" size="sm">
                {t('teamsPage.unplaced.action', { count: unplacedEntries.length })}
              </ButtonLink>
            </Group>
          )}
        </Notice>
      )}

      {/* REQ-45 / 7a: placed anyway and marked. */}
      {summary.profileIncompleteCount > 0 && (
        <Notice tone="caution">
          <p>{t('teamsPage.incomplete', { count: summary.profileIncompleteCount })}</p>
        </Notice>
      )}

      <ul className="ek-summary-tiles" aria-label={t('teamsPage.summary.label')}>
        <SummaryTile
          label={t('teamsPage.criteria.requiredSkills')}
          value={
            // The API's counts per team and required skill, in the SRS format (as on #48).
            hasSkillCounts(summary.requiredSkills)
              ? t('teamsPage.summary.skillCounts', summary.requiredSkills)
              : null
          }
        />
        {summary.experience && (
          <SummaryTile
            label={t('teamsPage.criteria.experience')}
            value={t('teamsPage.summary.met', summary.experience)}
          />
        )}
        {summary.preferredRoles && (
          <SummaryTile
            label={t('teamsPage.criteria.preferredRoles')}
            value={t('teamsPage.summary.met', summary.preferredRoles)}
          />
        )}
        <SummaryTile
          label={t('teamsPage.criteria.sharedHours')}
          value={
            noHoursMinimum(teams)
              ? t('teamsPage.summary.noMinimum')
              : t('teamsPage.summary.met', summary.sharedHours)
          }
        />
      </ul>

      <div className="ek-teams-table">
        <TeamsTable
          teams={teams}
          base={base}
          showExperience={showExperience}
          showRoles={showRoles}
        />
        <Group justify="space-between" className="ek-teams-footer" gap="sm">
          <Text size="sm" c="dimmed">
            {t('teamsPage.count', { count: teams.length })}
          </Text>
          {linkedScreens.modify && (
            <ActionLink to={`${base}/teams/modify`} kind="secondary" disabled={generating}>
              {t(published ? 'teamsPage.actions.modify' : 'teamsPage.actions.edit')}
            </ActionLink>
          )}
        </Group>
      </div>
    </Stack>
  );
}

/** A ButtonLink, or the same button disabled (not a link) while it cannot be used (REL-2). */
function ActionLink({
  to,
  kind,
  disabled,
  children,
}: {
  to: string;
  kind?: 'primary' | 'secondary';
  disabled: boolean;
  children: string;
}) {
  if (disabled)
    return (
      <Button kind={kind} disabled>
        {children}
      </Button>
    );
  return (
    <ButtonLink to={to} kind={kind}>
      {children}
    </ButtonLink>
  );
}

/** One row per team with the status of each criterion (frame 23); also used by Compare. */
export function TeamsTable({
  teams,
  base,
  showExperience,
  showRoles,
  label,
}: {
  teams: readonly Team[];
  base: string;
  showExperience: boolean;
  showRoles: boolean;
  label?: string;
}) {
  const { t } = useTranslation();
  return (
    <Table.ScrollContainer minWidth={720}>
      <Table verticalSpacing="sm" aria-label={label ?? t('teamsPage.table')}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('teamsPage.columns.team')}</Table.Th>
            <Table.Th>{t('teamsPage.columns.members')}</Table.Th>
            <Table.Th>{t('teamsPage.columns.skills')}</Table.Th>
            {showExperience && <Table.Th>{t('teamsPage.columns.experience')}</Table.Th>}
            {showRoles && <Table.Th>{t('teamsPage.columns.roles')}</Table.Th>}
            <Table.Th>{t('teamsPage.columns.sharedHours')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {teams.map((team) => (
            <TeamRow
              key={team.id}
              team={team}
              to={`${base}/teams/${team.id}`}
              showExperience={showExperience}
              showRoles={showRoles}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function SummaryTile({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation();
  return (
    <li className="ek-summary-tile">
      <span className="ek-summary-tile-label">{label}</span>
      <span className="ek-summary-tile-value">{value ?? t('teamsPage.summary.notSet')}</span>
    </li>
  );
}

function TeamRow({
  team,
  to,
  showExperience,
  showRoles,
}: {
  team: Team;
  to: string;
  showExperience: boolean;
  showRoles: boolean;
}) {
  const { t } = useTranslation();
  const language = currentLanguage();
  const e = team.evaluation;
  const skills = skillsStatus(team);
  const experience = metStatus(e.experience.status);
  const roles = metStatus(e.roles.status);
  const hours = metStatus(e.sharedHours.status);
  // Minimum 0: the hours alone, without a met tone (Sara, 16 Dec).
  const noMinimum = e.sharedHours.minimum === 0;
  const names = shortNames(team.members);
  const title = t('teamsPage.teamTitle', { number: team.number });

  return (
    <Table.Tr data-tone={rowTone(team) ?? undefined} className="ek-team-row">
      <Table.Td>
        {linkedScreens.teamDetails ? (
          <Anchor component={Link} to={to} fw={600} aria-label={t('teamsPage.details', { title })}>
            {title}
          </Anchor>
        ) : (
          <Text fw={600} size="sm">
            {title}
          </Text>
        )}
        {e.sizeStatus !== 'ok' && (
          <Text size="xs" c="dimmed">
            {t(`teamsPage.size.${e.sizeStatus}`, { count: e.size })}
          </Text>
        )}
        {/* Phone: the members move under the team name so the statuses stay on screen. */}
        <Text size="xs" c="dimmed" className="ek-members-inline">
          {names.join(', ')}
        </Text>
      </Table.Td>
      <Table.Td>
        <Group gap="xs" wrap="nowrap">
          <span className="ek-avatars" aria-hidden="true">
            {team.members.map((m) => (
              <span key={m.entryId} className="ek-avatar">
                {initialsOf(m.fullName ?? m.email, language)}
              </span>
            ))}
          </span>
          <span className="ek-member-names">
            {team.members.map((m, i) => (
              <span key={m.entryId}>
                {i > 0 && ', '}
                {names[i]}
                {m.profileIncomplete && (
                  // REQ-45: the fixed label as a pill, never a symbol on its own.
                  <>
                    <VisuallyHidden>:</VisuallyHidden>{' '}
                    <StatusBadge kind="caution" label={t('teamsPage.profileIncomplete')} />
                  </>
                )}
              </span>
            ))}
          </span>
        </Group>
      </Table.Td>
      <Table.Td>
        {skills ? (
          <StatusBadge kind={KIND[skills]} label={t(`components.criterion.${skills}`)} />
        ) : (
          <Text size="sm" c="dimmed">
            —
          </Text>
        )}
      </Table.Td>
      {showExperience && (
        <Table.Td>
          {experience && (
            <StatusBadge kind={KIND[experience]} label={t(`components.criterion.${experience}`)} />
          )}
        </Table.Td>
      )}
      {showRoles && (
        <Table.Td>
          {roles && <StatusBadge kind={KIND[roles]} label={t(`components.criterion.${roles}`)} />}
        </Table.Td>
      )}
      <Table.Td>
        {/* The hours in the pill, toned by the status ("5 h"); the status and the minimum for screen readers. */}
        {hours && (
          <>
            <StatusBadge
              kind={noMinimum ? 'neutral' : KIND[hours]}
              label={t('teamsPage.hours', { count: e.sharedHours.hours })}
            />
            <VisuallyHidden>
              {noMinimum
                ? t('teamsPage.hoursNoMinimum')
                : t('teamsPage.hoursStatus', {
                    status: t(`components.criterion.${hours}`),
                    minimum: e.sharedHours.minimum,
                  })}
            </VisuallyHidden>
          </>
        )}
      </Table.Td>
    </Table.Tr>
  );
}
