import { Anchor, Center, Checkbox, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { errorMessage, hasErrorCode, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { Button, StatusBadge, type StatusKind } from '../../components';
import { formatDateTime } from '../../i18n/format';
import { projectKey, projectsKey, useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import {
  blockingOfKind,
  nameOf,
  placedCount,
  placementKinds,
  publishTeams,
  usePublicationCheck,
  warningsByTeam,
  type PublicationCheck,
  type Warning,
} from './publish';
import { linkedScreens, sizeRange, skillsStatus, useTeams } from './teams';
import { TeamsHeader, type TeamsPageState } from './TeamsPage';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];
type Team = Schemas['Team'];

/**
 * Approve & Publish Teams (SRS 3.2, REQ-63 – 66; design Figure 4.9). Final check, warnings per
 * team, what publishing does, then "I've reviewed the warnings" and Publish teams.
 */
export function PublishPage() {
  const { id = '' } = useParams();
  const project = useInstructorProject(id);
  return <QueryBoundary query={project}>{(data) => <PublishView project={data} />}</QueryBoundary>;
}

function PublishView({ project }: { project: Project }) {
  const { t } = useTranslation();
  const published = project.state === 'published';
  const check = usePublicationCheck(project.id, !published);
  const teams = useTeams(project.id); // header: teams of N, draft date
  const teamsPath = `/instructor/projects/${project.id}/teams`;

  let body;
  if (published) {
    // 6a: published already, nothing to confirm again.
    body = (
      <Notice tone="positive">
        <p>
          {t('publishPage.alreadyPublished', {
            date: project.publishedAt ? formatDateTime(project.publishedAt) : '',
          })}
        </p>
        <Group>
          <ButtonLink to={teamsPath} kind="secondary" size="sm">
            {t('publishPage.viewTeams')}
          </ButtonLink>
        </Group>
      </Notice>
    );
  } else if (check.isPending) {
    body = (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  } else if (check.isError) {
    // 2a / 3b: no draft, or the check could not be loaded: nothing is published.
    const noDraft = hasErrorCode(check.error, 'NO_DRAFT');
    body = (
      <Notice tone="negative" title={t('publishPage.checkFailed')}>
        <p>{noDraft ? t('publishPage.noDraft') : errorMessage(check.error)}</p>
        <Group>
          {noDraft ? (
            <ButtonLink to={`/instructor/projects/${project.id}`} kind="secondary" size="sm">
              {t('teamsPage.noDraft.action')}
            </ButtonLink>
          ) : (
            <Button size="compact-sm" kind="secondary" onClick={() => void check.refetch()}>
              {t('common.status.retry')}
            </Button>
          )}
        </Group>
      </Notice>
    );
  } else {
    body = <CheckView project={project} check={check.data} onReload={() => check.refetch()} />;
  }

  return (
    <Stack gap="lg" maw={1100}>
      <TeamsHeader project={project} configuration={teams.data} />
      <Anchor component={Link} to={teamsPath} size="sm" className="ek-back-link">
        ← {t('teamsPage.title')}
      </Anchor>
      <div>
        <Title order={2} size="h3">
          {t('publishPage.title')}
        </Title>
        <Text size="sm" c="dimmed">
          {t('publishPage.subtitle')}
        </Text>
      </div>
      {body}
    </Stack>
  );
}

function CheckView({
  project,
  check,
  onReload,
}: {
  project: Project;
  check: PublicationCheck;
  onReload: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const teamsPath = `/instructor/projects/${project.id}/teams`;
  const hasWarnings = check.warnings.length > 0;

  const publish = useMutation({
    meta: { silent: true }, // the answer is shown above the buttons
    mutationFn: () => publishTeams(project.id, check.revision, hasWarnings && acknowledged),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: projectKey(project.id) });
      void queryClient.invalidateQueries({ queryKey: projectsKey, exact: true });
      // D32 / 8a: published either way; the teams page says whether students were notified.
      const state: TeamsPageState = {
        published: true,
        notificationFailed: result.notificationFailed,
      };
      void navigate(teamsPath, { state });
    },
    onError: (error) => {
      setConfirming(false); // the reason shows on the page
      // 6c and the server's own checks: reload what is current; the instructor reviews again.
      if (
        hasErrorCode(error, 'STALE_REVISION') ||
        hasErrorCode(error, 'PUBLICATION_BLOCKED') ||
        hasErrorCode(error, 'WARNINGS_NOT_ACKNOWLEDGED')
      ) {
        setAcknowledged(false);
        void onReload();
        void queryClient.invalidateQueries({ queryKey: projectKey(project.id) });
      }
    },
  });

  const blocked = !check.canPublish || check.blocking.length > 0;
  const canSend = !blocked && (!hasWarnings || acknowledged);

  return (
    <Stack gap="md">
      {blocked && (
        <Notice tone="negative" title={t('publishPage.blocked.title')}>
          <p>{t('publishPage.blocked.body')}</p>
          <Group>
            {linkedScreens.modify && (
              <ButtonLink to={`${teamsPath}/modify`} kind="secondary" size="sm">
                {t('teamsPage.actions.edit')}
              </ButtonLink>
            )}
            <ButtonLink to={`/instructor/projects/${project.id}`} kind="secondary" size="sm">
              {t('publishPage.blocked.generate')}
            </ButtonLink>
          </Group>
        </Notice>
      )}

      <div className="ek-publish-grid">
        <FinalCheck project={project} check={check} />
        <Warnings check={check} />
      </div>

      <section className="ek-panel" aria-labelledby="publish-effects">
        <h3 id="publish-effects" className="ek-panel-title">
          {t('publishPage.effects.title')}
        </h3>
        <ul className="ek-publish-effects">
          <li>{t('publishPage.effects.all', { count: check.teams.length })}</li>
          <li>{t('publishPage.effects.visible')}</li>
          <li>{t('publishPage.effects.locked')}</li>
        </ul>
      </section>

      {publish.isError && (
        <Notice tone="negative" title={t('publishPage.failed')}>
          <p>{errorMessage(publish.error)}</p>
        </Notice>
      )}

      <div className="ek-panel ek-publish-confirm">
        {hasWarnings && !blocked ? (
          <Checkbox
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.currentTarget.checked)}
            label={t('publishPage.acknowledge', { count: check.warnings.length })}
          />
        ) : (
          <span />
        )}
        <Group gap="sm">
          <ButtonLink to={teamsPath} kind="ghost">
            {t('publishPage.cancel')}
          </ButtonLink>
          <Button onClick={() => setConfirming(true)} disabled={!canSend || publish.isPending}>
            {t('publishPage.publish')}
          </Button>
        </Group>
      </div>

      {/* Publishing can't be undone: one more confirmation (review on #59). */}
      <Modal
        opened={confirming}
        onClose={() => !publish.isPending && setConfirming(false)}
        title={t('publishPage.confirm.title', { count: check.teams.length })}
      >
        <p className="ek-confirm-text">{t('publishPage.confirm.body')}</p>
        <Group justify="flex-end" gap="sm">
          <Button
            kind="secondary"
            onClick={() => setConfirming(false)}
            disabled={publish.isPending}
          >
            {t('publishPage.confirm.cancel')}
          </Button>
          <Button onClick={() => publish.mutate()} loading={publish.isPending}>
            {t('publishPage.confirm.publish')}
          </Button>
        </Group>
      </Modal>
    </Stack>
  );
}

/** REQ-63 and the size check of step 3: Passed, or who is affected. */
function FinalCheck({ project, check }: { project: Project; check: PublicationCheck }) {
  const { t } = useTranslation();
  const placement = blockingOfKind(check, placementKinds);
  const notOnList = blockingOfKind(check, ['not_on_class_list']);
  const sizeWarnings = check.warnings.filter((w) => w.kind === 'size');
  const range = sizeRange(check.teams);
  const names = (list: readonly { fullName: string | null; email: string }[]) =>
    list.map(nameOf).join(', ');
  const unplaced = placement.filter((b) => b.kind === 'unplaced');
  const twice = placement.filter((b) => b.kind === 'in_two_teams');

  return (
    <section className="ek-panel" aria-labelledby="publish-check">
      <h3 id="publish-check" className="ek-panel-title">
        {t('publishPage.check.title')}
      </h3>
      <ul className="ek-check-list">
        <CheckRow
          title={t('publishPage.check.placed')}
          status={placement.length === 0 ? 'passed' : 'blocked'}
          details={
            placement.length === 0
              ? [
                  t('publishPage.check.placedDetail', {
                    placed: placedCount(check.teams),
                    total: project.counts.students,
                    count: check.teams.length,
                  }),
                ]
              : [
                  unplaced.length > 0 &&
                    t('publishPage.check.unplaced', {
                      count: unplaced.length,
                      names: names(unplaced),
                    }),
                  twice.length > 0 &&
                    t('publishPage.check.twice', { count: twice.length, names: names(twice) }),
                ]
          }
        />
        <CheckRow
          title={t('publishPage.check.classList')}
          status={notOnList.length === 0 ? 'passed' : 'blocked'}
          details={[
            notOnList.length === 0
              ? t('publishPage.check.classListDetail')
              : t('publishPage.check.notOnList', {
                  count: notOnList.length,
                  names: names(notOnList),
                }),
          ]}
        />
        <CheckRow
          title={t('publishPage.check.sizes')}
          status={sizeWarnings.length === 0 ? 'passed' : 'warning'}
          details={[
            sizeWarnings.length > 0
              ? t('publishPage.check.sizesWarning', { count: sizeWarnings.length })
              : range && range.min === range.max
                ? t('publishPage.check.sizesSame', { count: range.min })
                : range
                  ? t('publishPage.check.sizesRange', range)
                  : '',
          ]}
        />
      </ul>
    </section>
  );
}

const CHECK_KIND: Record<'passed' | 'blocked' | 'warning', StatusKind> = {
  passed: 'positive',
  blocked: 'negative',
  warning: 'caution',
};

function CheckRow({
  title,
  status,
  details,
}: {
  title: string;
  status: 'passed' | 'blocked' | 'warning';
  details: (string | false)[];
}) {
  const { t } = useTranslation();
  return (
    <li className="ek-check-row" data-status={status}>
      <div>
        <p className="ek-check-title">{title}</p>
        {details.filter(Boolean).map((d) => (
          <Text key={d as string} size="sm" c="dimmed">
            {d}
          </Text>
        ))}
      </div>
      <StatusBadge kind={CHECK_KIND[status]} label={t(`publishPage.check.status.${status}`)} />
    </li>
  );
}

/** REQ-64 / 4a: each team with warnings, what is short, and the statuses. */
function Warnings({ check }: { check: PublicationCheck }) {
  const { t } = useTranslation();
  const groups = warningsByTeam(check.warnings);
  const teamCount = groups.filter((g) => g.teamId !== null).length;
  return (
    <section className="ek-panel" aria-labelledby="publish-warnings">
      <Group justify="space-between" className="ek-panel-title-row">
        <h3 id="publish-warnings" className="ek-panel-title">
          {t('publishPage.warnings.title')}
        </h3>
        {teamCount > 0 && (
          <StatusBadge
            kind="caution"
            label={t('publishPage.warnings.teams', { count: teamCount })}
          />
        )}
      </Group>
      {groups.length === 0 ? (
        <Text size="sm" c="dimmed" className="ek-warnings-none">
          {t('publishPage.warnings.none')}
        </Text>
      ) : (
        <ul className="ek-warning-list">
          {groups.map((group) => {
            const team = check.teams.find((tm) => tm.id === group.teamId);
            return (
              <li key={group.teamId ?? 'project'} className="ek-warning-row">
                <div>
                  <p className="ek-check-title">
                    {group.teamNumber !== null
                      ? t('teamsPage.teamTitle', { number: group.teamNumber })
                      : t('publishPage.warnings.project')}
                  </p>
                  <Text size="sm" c="dimmed">
                    {group.warnings.flatMap((w) => describe(w, team, t)).join(' · ')}
                  </Text>
                </div>
                <Group gap={6} wrap="wrap" justify="flex-end">
                  {badges(group.warnings, team).map(({ kind, key }) => (
                    <StatusBadge key={key} kind={kind} label={t(key)} />
                  ))}
                </Group>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Short phrases from the team's own evaluation; the warning kind alone when the team is unknown. */
function describe(w: Warning, team: Team | undefined, t: TFunction): string[] {
  if (!team) return [t(`publishPage.warnings.kind.${w.kind}`)];
  const e = team.evaluation;
  switch (w.kind) {
    case 'size':
      return [t(`teamsPage.size.${e.sizeStatus}`, { count: e.size })];
    case 'required_skill':
      return e.skills
        .filter((s) => s.status !== 'covered')
        .map((s) =>
          t(
            s.status === 'weak'
              ? 'publishPage.warnings.skillWeak'
              : 'publishPage.warnings.skillMissing',
            {
              name: s.name,
            },
          ),
        );
    case 'experience':
      return [t('publishPage.warnings.experience')];
    case 'preferred_roles': {
      const missing = e.roles.items.filter((r) => !r.met).map((r) => r.name);
      return missing.length > 0
        ? missing.map((name) => t('publishPage.warnings.role', { name }))
        : [t('publishPage.warnings.kind.preferred_roles')];
    }
    case 'shared_hours':
      return [
        t('publishPage.warnings.hours', {
          hours: e.sharedHours.hours,
          minimum: e.sharedHours.minimum,
        }),
      ];
  }
}

/** One badge per status shown (Weak / Missing / Not met / size), never a combined score. */
function badges(warnings: readonly Warning[], team: Team | undefined) {
  const out: { kind: StatusKind; key: string }[] = [];
  const kinds = new Set(warnings.map((w) => w.kind));
  if (kinds.has('size')) out.push({ kind: 'caution', key: 'publishPage.warnings.sizeBadge' });
  if (kinds.has('required_skill')) {
    const status = team ? skillsStatus(team) : 'weak';
    out.push(
      status === 'missing'
        ? { kind: 'negative', key: 'components.criterion.missing' }
        : { kind: 'caution', key: 'components.criterion.weak' },
    );
  }
  if (kinds.has('experience') || kinds.has('preferred_roles') || kinds.has('shared_hours'))
    out.push({ kind: 'negative', key: 'components.criterion.notMet' });
  return out;
}
