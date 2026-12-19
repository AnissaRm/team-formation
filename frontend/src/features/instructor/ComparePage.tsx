import { Anchor, Center, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError, errorMessage, hasErrorCode, type Schemas } from '../../api';
import { QueryBoundary } from '../../app/QueryBoundary';
import { Button } from '../../components';
import { projectKey, projectsKey, useInstructorProject } from './api';
import { ButtonLink } from './ButtonLink';
import {
  alternativesKey,
  comparisonRows,
  metDelta,
  selectAlternative,
  startAlternatives,
  useAlternative,
  useAlternatives,
  type Alternatives,
  type Row,
  type Summary,
} from './compare';
import { generationPolling, useGenerationRun } from './generation';
import { teamsKey, useTeams, type Configuration } from './teams';
import { TeamsHeader, TeamsTable, type TeamsPageState } from './TeamsPage';
import { Notice } from './ui';
import './instructor.css';
import './projectPage.css';

type Project = Schemas['ProjectInstructorView'];

/**
 * Compare alternatives (Figma frame 25; SRS 3.2 Compare Alternative Configurations, REQ-51 – 54).
 * The draft and up to two options side by side, one criterion per row, no overall score.
 */
export function ComparePage() {
  const { id = '' } = useParams();
  // Polls while a run is going (started here or elsewhere), like the project page.
  const project = useInstructorProject(id, generationPolling.intervalMs);
  return <QueryBoundary query={project}>{(data) => <CompareView project={data} />}</QueryBoundary>;
}

function CompareView({ project }: { project: Project }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const teamsPath = `/instructor/projects/${project.id}/teams`;
  const published = project.state === 'published';
  const teams = useTeams(project.id); // header
  const alternatives = useAlternatives(project.id, !published);
  const [runId, setRunId] = useState<string | null>(null);

  // A run that ended elsewhere: the project leaves "generating", reload the options.
  const wasGenerating = useRef(project.state === 'generating');
  useEffect(() => {
    if (wasGenerating.current && project.state !== 'generating')
      void queryClient.invalidateQueries({ queryKey: alternativesKey(project.id), exact: true });
    wasGenerating.current = project.state === 'generating';
  }, [project.state, project.id, queryClient]);

  const start = useMutation({
    meta: { silent: true },
    mutationFn: () => startAlternatives(project.id),
    onSuccess: ({ runId: id }) => {
      setRunId(id);
      void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
    },
    // Published, no draft or a run elsewhere since the page loaded (2a, 2b, 1a): reload, so the
    // page shows the state the server answered.
    onError: () => reloadCompare(queryClient, project.id),
  });
  // 2a, 2b: the page itself says so once reloaded; no second message above it.
  const startErrorShown =
    start.isError &&
    !hasErrorCode(start.error, 'PROJECT_PUBLISHED') &&
    !hasErrorCode(start.error, 'NO_DRAFT');

  let body;
  if (published) {
    // 2b: no alternatives once the teams are published.
    body = (
      <Notice tone="info">
        <p>{t('comparePage.published')}</p>
        <Group>
          <ButtonLink to={teamsPath} kind="secondary" size="sm">
            {t('publishPage.viewTeams')}
          </ButtonLink>
        </Group>
      </Notice>
    );
  } else if (alternatives.isPending) {
    body = (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  } else if (alternatives.isError) {
    const noDraft = hasErrorCode(alternatives.error, 'NO_DRAFT');
    body = (
      <Notice tone="negative">
        <p>{noDraft ? t('comparePage.noDraft') : errorMessage(alternatives.error)}</p>
        <Group>
          {noDraft ? (
            <ButtonLink to={`/instructor/projects/${project.id}`} kind="secondary" size="sm">
              {t('teamsPage.noDraft.action')}
            </ButtonLink>
          ) : (
            <Button size="compact-sm" kind="secondary" onClick={() => void alternatives.refetch()}>
              {t('common.status.retry')}
            </Button>
          )}
        </Group>
      </Notice>
    );
  } else {
    body = <Comparison project={project} data={alternatives.data} />;
  }

  const running = runId !== null || project.state === 'generating';

  return (
    <Stack gap="lg" maw={1100}>
      <TeamsHeader project={project} configuration={teams.data} />
      <Anchor component={Link} to={teamsPath} size="sm" className="ek-back-link">
        ← {t('teamsPage.title')}
      </Anchor>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <div>
          <Title order={2} size="h3">
            {t('teamsPage.actions.compare')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('comparePage.subtitle')}
          </Text>
        </div>
        {!published && (
          <Button
            kind="secondary"
            onClick={() => start.mutate()}
            loading={start.isPending}
            // Not while a run is going, the options load, or they could not be loaded (part 3 review).
            disabled={running || alternatives.isPending || alternatives.isError}
          >
            {t('comparePage.generate')}
          </Button>
        )}
      </Group>

      {startErrorShown && (
        <Notice tone="negative" title={t('comparePage.notStarted')}>
          <p>{errorMessage(start.error)}</p>
        </Notice>
      )}
      {runId !== null ? (
        <RunStatus project={project} runId={runId} onEnd={() => setRunId(null)} />
      ) : (
        project.state === 'generating' && (
          <Notice tone="info">
            <p>{t('comparePage.running')}</p>
          </Notice>
        )
      )}
      {body}
    </Stack>
  );
}

/** Polls the alternatives run. Success: show the options. Failure: why, the draft is kept. */
function RunStatus({
  project,
  runId,
  onEnd,
}: {
  project: Project;
  runId: string;
  onEnd: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const run = useGenerationRun(runId);
  const status = run.data?.status;

  const errorCode = run.data?.errorCode;
  // The draft was published or removed while the options were made: the page reloads into
  // "published" (2b) or "no draft" (2a), which says so, so this status ends.
  const draftGone = errorCode === 'PROJECT_PUBLISHED' || errorCode === 'NO_DRAFT';

  useEffect(() => {
    if (status !== 'succeeded' && status !== 'failed') return;
    if (status === 'succeeded') {
      void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
      void queryClient
        .invalidateQueries({ queryKey: alternativesKey(project.id), exact: true })
        .then(onEnd);
    } else {
      // STALE_REVISION: the draft changed meanwhile, so its summary is reloaded too.
      const reloaded = reloadCompare(queryClient, project.id);
      if (draftGone) void reloaded.then(onEnd);
    }
  }, [status, draftGone, project.id, queryClient, onEnd]);

  if (status === 'failed' && errorCode === 'STALE_REVISION') {
    // 3c: the server discarded options made from a draft that changed during the run.
    return (
      <Notice tone="caution" title={t('comparePage.stale.runTitle')}>
        <p>{t('comparePage.stale.runBody')}</p>
        <Group>
          <Button size="compact-sm" kind="secondary" onClick={onEnd}>
            {t('comparePage.dismiss')}
          </Button>
        </Group>
      </Notice>
    );
  }
  if (status === 'failed' && !draftGone) {
    // 3b / 3c, REQ-54: NO_ALTERNATIVE_FOUND, SOLVER_ERROR...; the draft is unchanged.
    const failure = new ApiError({ status: 0, code: run.data?.errorCode ?? 'INTERNAL_ERROR' });
    return (
      <Notice tone="negative" title={t('comparePage.failed')}>
        <p>
          {hasErrorCode(failure, 'TEAM_SIZE_NOT_POSSIBLE')
            ? t('projectPage.generate.failedTeamSize')
            : errorMessage(failure)}
        </p>
        <Group>
          <Button size="compact-sm" kind="secondary" onClick={onEnd}>
            {t('comparePage.dismiss')}
          </Button>
        </Group>
      </Notice>
    );
  }
  return (
    <div className="ek-run" role="status" aria-live="polite">
      <Loader size="sm" aria-hidden="true" />
      <div>
        <p className="ek-run-title">{t('comparePage.running')}</p>
        <p>{t('projectPage.generate.running.body')}</p>
      </div>
    </div>
  );
}

/** Reloads what the page shows: the project's state, the draft and the options. */
function reloadCompare(queryClient: QueryClient, projectId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: projectKey(projectId), exact: true }),
    queryClient.invalidateQueries({ queryKey: alternativesKey(projectId), exact: true }),
    queryClient.invalidateQueries({ queryKey: teamsKey(projectId), exact: true }),
  ]);
}

const OPTION_LABELS = ['comparePage.optionA', 'comparePage.optionB'] as const;

function Comparison({ project, data }: { project: Project; data: Alternatives }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [viewing, setViewing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  // The option asked for no longer exists: the draft was regenerated, replaced or changed.
  const [outdated, setOutdated] = useState(false);
  const draft = data.draft;
  const rows = comparisonRows(draft.summary);
  const columns = [
    {
      id: draft.configurationId,
      label: t('comparePage.draft'),
      summary: draft.summary,
      isDraft: true,
    },
    ...data.alternatives.map((a, i) => ({
      id: a.configurationId,
      label: t(OPTION_LABELS[i] ?? 'comparePage.optionB'),
      summary: a.summary,
      isDraft: false,
    })),
  ];
  const phone = useMediaQuery('(max-width: 40em)');
  const labelOf = (id: string) => columns.find((c) => c.id === id)?.label ?? '';

  const select = useMutation({
    meta: { silent: true },
    mutationFn: (configId: string) => selectAlternative(project.id, configId),
    onSuccess: (configuration, configId) => {
      queryClient.setQueryData(teamsKey(project.id), configuration);
      void queryClient.invalidateQueries({ queryKey: projectKey(project.id) });
      void queryClient.invalidateQueries({ queryKey: projectsKey, exact: true });
      const state: TeamsPageState = { replacedBy: labelOf(configId) };
      void navigate(`/instructor/projects/${project.id}/teams`, { state });
    },
    // The select contract (Anissa, 15 Dec): 404 NOT_FOUND when the option no longer exists (7c),
    // 409 PROJECT_PUBLISHED (2b) or GENERATION_RUNNING (1a), 422 without confirmReplace, 500 when
    // the save fails (10a). No STALE_REVISION or NO_DRAFT here: those come from the run only.
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        setConfirming(null);
        setViewing(null);
        setOutdated(true);
      }
      // NOT_FOUND reloads the options; PROJECT_PUBLISHED reloads into "published", and
      // GENERATION_RUNNING into the run in progress. Anything else keeps the confirmation (10a).
      if (
        hasErrorCode(error, 'NOT_FOUND') ||
        hasErrorCode(error, 'PROJECT_PUBLISHED') ||
        hasErrorCode(error, 'GENERATION_RUNNING')
      )
        reloadCompare(queryClient, project.id);
    },
  });

  type Column = (typeof columns)[number];
  const actions = (c: Column) => (
    <Stack gap={8} align="flex-start">
      <Anchor
        component="button"
        type="button"
        size="sm"
        aria-expanded={viewing === c.id}
        aria-label={t('comparePage.viewTeamsOf', { label: c.label })}
        onClick={() => setViewing(viewing === c.id ? null : c.id)}
      >
        {t(viewing === c.id ? 'comparePage.hideTeams' : 'comparePage.viewTeams')}
      </Anchor>
      {c.isDraft ? (
        <ButtonLink to={`/instructor/projects/${project.id}/teams`} kind="secondary" size="sm">
          {t('comparePage.keep')}
        </ButtonLink>
      ) : (
        <Button
          size="sm"
          aria-label={t('comparePage.useOf', { label: c.label })}
          onClick={() => {
            select.reset();
            setOutdated(false);
            setConfirming(c.id);
          }}
          disabled={select.isPending}
        >
          {t('comparePage.use')}
        </Button>
      )}
    </Stack>
  );

  return (
    <Stack gap="md">
      {outdated && (
        <Notice tone="caution" title={t('comparePage.stale.selectTitle')}>
          <p>{t('comparePage.stale.selectBody')}</p>
          <Group>
            <Button size="compact-sm" kind="secondary" onClick={() => setOutdated(false)}>
              {t('comparePage.dismiss')}
            </Button>
          </Group>
        </Notice>
      )}
      {data.alternatives.length === 0 && (
        <Notice tone="info">
          <p>{t('comparePage.none')}</p>
        </Notice>
      )}
      {phone ? (
        // Phone: one block per configuration with its rows, so they compare without scrolling.
        <div className="ek-compare-stack">
          {columns.map((c) => (
            <section
              key={c.id}
              className="ek-panel ek-compare-block"
              data-draft={c.isDraft || undefined}
              aria-label={c.label}
            >
              <h3 className="ek-panel-title">{c.label}</h3>
              <dl className="ek-compare-rows">
                {rows.map((row) => (
                  <div key={row}>
                    <dt>{t(`comparePage.rows.${row}`)}</dt>
                    <dd>
                      <Cell
                        row={row}
                        summary={c.summary}
                        draft={c.isDraft ? null : draft.summary}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="ek-compare-block-actions">{actions(c)}</div>
            </section>
          ))}
        </div>
      ) : (
        <div className="ek-teams-table">
          <div className="ek-compare-scroll">
            <table className="ek-compare" aria-label={t('comparePage.table')}>
              <thead>
                <tr>
                  <td />
                  {columns.map((c) => (
                    <th key={c.id} scope="col" data-draft={c.isDraft || undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row}>
                    <th scope="row">{t(`comparePage.rows.${row}`)}</th>
                    {columns.map((c) => (
                      <td key={c.id} data-draft={c.isDraft || undefined}>
                        <Cell
                          row={row}
                          summary={c.summary}
                          draft={c.isDraft ? null : draft.summary}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td />
                  {columns.map((c) => (
                    <td key={c.id} data-draft={c.isDraft || undefined}>
                      {actions(c)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Text size="sm" c="dimmed">
        {t('comparePage.replaceNote')}
      </Text>

      {confirming && (
        // REQ-53: the draft is replaced only after this confirmation.
        <Notice
          tone="caution"
          title={t('comparePage.confirm.title', { label: labelOf(confirming) })}
        >
          <p>{t('comparePage.confirm.body')}</p>
          {select.isError && <p>{errorMessage(select.error)}</p>}
          <Group gap="sm">
            <Button
              size="compact-sm"
              loading={select.isPending}
              onClick={() => select.mutate(confirming)}
            >
              {t('comparePage.confirm.replace')}
            </Button>
            <Button
              size="compact-sm"
              kind="ghost"
              onClick={() => setConfirming(null)}
              disabled={select.isPending}
            >
              {t('comparePage.confirm.cancel')}
            </Button>
          </Group>
        </Notice>
      )}

      {viewing && (
        <ViewTeams
          project={project}
          configId={viewing}
          isDraft={viewing === draft.configurationId}
          label={labelOf(viewing)}
        />
      )}
    </Stack>
  );
}

function Cell({ row, summary, draft }: { row: Row; summary: Summary; draft: Summary | null }) {
  const { t } = useTranslation();
  if (row === 'requiredSkills') {
    const counts = summary.requiredSkills;
    return counts.covered + counts.weak + counts.missing > 0 ? (
      <span className="ek-compare-value">{t('teamsPage.summary.skillCounts', counts)}</span>
    ) : (
      <Text size="sm" c="dimmed">
        {t('teamsPage.summary.notSet')}
      </Text>
    );
  }
  const met = summary[row];
  if (!met) return null;
  const delta = draft ? metDelta(row, summary, draft) : null;
  return (
    <span>
      <span className="ek-compare-value">{t('teamsPage.summary.met', met)}</span>
      {delta !== null && (
        <span className="ek-compare-delta" data-sign={Math.sign(delta)}>
          {' '}
          {delta === 0
            ? t('comparePage.noChange')
            : t(delta > 0 ? 'comparePage.more' : 'comparePage.fewer', { count: Math.abs(delta) })}
        </span>
      )}
    </span>
  );
}

/** REQ-52 step 6: the teams of one configuration, with every criterion per team. */
function ViewTeams({
  project,
  configId,
  isDraft,
  label,
}: {
  project: Project;
  configId: string;
  isDraft: boolean;
  label: string;
}) {
  const { t } = useTranslation();
  const draft = useTeams(project.id);
  const option = useAlternative(project.id, isDraft ? null : configId);
  const query = isDraft ? draft : option;
  if (query.isPending)
    return (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  if (query.isError)
    return (
      <Notice tone="negative">
        <p>{errorMessage(query.error)}</p>
      </Notice>
    );
  const config: Configuration = query.data;
  return (
    <section className="ek-teams-table" aria-label={t('comparePage.teamsOf', { label })}>
      <h3 className="ek-panel-title">{t('comparePage.teamsOf', { label })}</h3>
      <TeamsTable
        teams={config.teams}
        base={`/instructor/projects/${project.id}`}
        showExperience={config.summary.experience !== null}
        showRoles={config.summary.preferredRoles !== null}
        label={t('comparePage.teamsOf', { label })}
      />
    </section>
  );
}
