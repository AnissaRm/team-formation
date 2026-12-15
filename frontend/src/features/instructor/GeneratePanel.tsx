import { Group, Loader, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ApiError, errorMessage, hasErrorCode, isApiError, type Schemas } from '../../api';
import { Button } from '../../components';
import { formatDateTime } from '../../i18n/format';
import { projectKey, projectsKey } from './api';
import { ButtonLink } from './ButtonLink';
import {
  CRITERIA,
  IMPORTANCE_LEVELS,
  SLOW_RUN_SECONDS,
  sizeSuggestions,
  startGeneration,
  useGenerationRun,
  type Importance,
} from './generation';
import { Notice } from './ui';

type Project = Schemas['ProjectInstructorView'];

interface GeneratePanelProps {
  project: Project;
  /** The run this page started; kept by the page so it can stop polling the project meanwhile. */
  runId: string | null;
  onRunChange: (runId: string | null) => void;
}

/**
 * Generate Teams (SRS 3.2, REQ-41 – 50): criterion importance, "Generate", then the run is polled
 * until it succeeds (the teams page opens) or fails (the reason is shown, the draft is unchanged).
 */
export function GeneratePanel({ project, runId, onRunChange }: GeneratePanelProps) {
  const { t } = useTranslation();

  return (
    <section className="ek-form-section" aria-labelledby="generate-title">
      <Stack gap="sm">
        <Title order={2} size="h4" id="generate-title">
          {t('projectPage.generate.title')}
        </Title>
        <GenerateBody project={project} runId={runId} onRunChange={onRunChange} />
      </Stack>
    </section>
  );
}

function GenerateBody({ project, runId, onRunChange }: GeneratePanelProps) {
  const { t } = useTranslation();
  const teamsPath = `/instructor/projects/${project.id}/teams`;

  // 2b: after publication, Generate Teams is not available.
  if (project.state === 'published') {
    return (
      <Notice tone="info">
        <p>{t('projectPage.generate.published')}</p>
        <Group>
          <ButtonLink to={teamsPath} kind="secondary" size="sm">
            {t('projectPage.generate.viewTeams')}
          </ButtonLink>
        </Group>
      </Notice>
    );
  }

  // 2a: before the lock date, say when generation becomes possible.
  if (project.state === 'open') {
    return (
      <Notice tone="info">
        <p>{t('projectPage.generate.notYet', { date: formatDateTime(project.lockAt) })}</p>
      </Notice>
    );
  }

  if (runId) return <RunProgress project={project} runId={runId} onRunChange={onRunChange} />;

  // A run started in another tab or before a reload: the page polls the project instead.
  if (project.state === 'generating') {
    return (
      <div className="ek-run" role="status" aria-live="polite">
        <Loader size="sm" aria-hidden="true" />
        <div>
          <p className="ek-run-title">{t('projectPage.generate.running.title')}</p>
          <p>{t('projectPage.generate.running.otherTab')}</p>
        </div>
      </div>
    );
  }

  return <GenerateForm project={project} onStarted={onRunChange} />;
}

/** Steps 3 – 5: importance per criterion (Normal by default), then Generate (5a confirmation). */
function GenerateForm({
  project,
  onStarted,
  failure,
}: {
  project: Project;
  onStarted: (runId: string) => void;
  failure?: unknown;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [importance, setImportance] = useState<Importance>(project.importance);
  const [confirming, setConfirming] = useState(false);
  const hasDraft = project.state === 'drafted';

  const start = useMutation({
    meta: { silent: true }, // every answer is shown in this panel
    mutationFn: (confirmReplace: boolean) =>
      startGeneration(project.id, importance, confirmReplace),
    onSuccess: ({ runId }) => {
      setConfirming(false);
      onStarted(runId);
      void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
    },
    onError: (error) => {
      // The server knows about a draft this page did not: ask first (5a). Any other answer
      // closes the question, so only the reason (and "Change team size") stays on screen.
      setConfirming(hasErrorCode(error, 'DRAFT_EXISTS'));
      // The state changed elsewhere (lock date, publication, another run): show the new state.
      if (
        hasErrorCode(error, 'GENERATION_RUNNING') ||
        hasErrorCode(error, 'GENERATION_NOT_ALLOWED')
      )
        void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
    },
  });

  const onGenerate = () => {
    if (hasDraft) setConfirming(true);
    else start.mutate(false);
  };

  const startError =
    start.isError && !hasErrorCode(start.error, 'DRAFT_EXISTS') ? start.error : null;

  return (
    <Stack gap="md">
      {failure !== undefined && (
        <Notice tone="negative" title={t('projectPage.generate.failed')}>
          {hasErrorCode(failure, 'TEAM_SIZE_NOT_POSSIBLE') ? (
            // A failed run carries only the code, no details: its own sentence, no numbers.
            <>
              <p>{t('projectPage.generate.failedTeamSize')}</p>
              <Group>
                <ButtonLink
                  to={`/instructor/projects/${project.id}/edit`}
                  kind="secondary"
                  size="sm"
                >
                  {t('projectPage.generate.changeTeamSize')}
                </ButtonLink>
              </Group>
            </>
          ) : (
            <>
              <p>{errorMessage(failure)}</p>
              {/* 8b: the same settings, one click (part 3 review); a draft still asks first. */}
              <Group>
                <Button
                  size="compact-sm"
                  kind="secondary"
                  onClick={onGenerate}
                  disabled={start.isPending || confirming}
                >
                  {t('common.status.retry')}
                </Button>
              </Group>
            </>
          )}
        </Notice>
      )}
      {hasDraft && (
        <Notice tone="caution">
          <p>{t('projectPage.generate.draftExists')}</p>
          <Group>
            <ButtonLink to={`/instructor/projects/${project.id}/teams`} kind="secondary" size="sm">
              {t('projectPage.generate.reviewDraft')}
            </ButtonLink>
          </Group>
        </Notice>
      )}

      <Text size="sm" c="dimmed">
        {t('projectPage.generate.intro')}
      </Text>

      <fieldset className="ek-importance" disabled={start.isPending}>
        <legend className="ek-field-label">{t('projectPage.generate.importance')}</legend>
        {CRITERIA.map((criterion) => {
          const unused = criterion === 'experience' && !project.experienceRequired;
          const labelId = `importance-${criterion}`;
          return (
            <div
              className="ek-importance-row"
              key={criterion}
              role="group"
              aria-labelledby={labelId}
            >
              <div>
                <span id={labelId} className="ek-importance-name">
                  {t(`projectPage.generate.criteria.${criterion}`)}
                </span>
                {unused && (
                  <Text size="xs" c="dimmed">
                    {t('projectPage.generate.experienceOff')}
                  </Text>
                )}
              </div>
              <SegmentedControl
                name={labelId}
                size="sm"
                disabled={unused || start.isPending}
                value={importance[criterion]}
                onChange={(value) =>
                  setImportance((current) => ({
                    ...current,
                    [criterion]: value as Importance[typeof criterion],
                  }))
                }
                data={IMPORTANCE_LEVELS.map((level) => ({
                  value: level,
                  label: t(`projectPage.generate.levels.${level}`),
                }))}
              />
            </div>
          );
        })}
      </fieldset>

      {startError !== null && <StartError project={project} error={startError} />}

      {confirming ? (
        <Notice tone="caution" title={t('projectPage.generate.confirm.title')}>
          <p>{t('projectPage.generate.confirm.body')}</p>
          <Group gap="sm">
            <Button size="sm" loading={start.isPending} onClick={() => start.mutate(true)}>
              {t('projectPage.generate.confirm.submit')}
            </Button>
            <Button
              size="sm"
              kind="ghost"
              disabled={start.isPending}
              onClick={() => {
                setConfirming(false);
                start.reset();
              }}
            >
              {t('projectPage.generate.confirm.cancel')}
            </Button>
          </Group>
        </Notice>
      ) : (
        <Group justify="flex-end">
          {/* 5b: one click starts one run; the button is busy until the server answers. */}
          <Button loading={start.isPending} onClick={onGenerate}>
            {t(hasDraft ? 'projectPage.generate.regenerate' : 'projectPage.generate.submit')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** Why the run did not start. 6a names the ranges that would work and links to the settings. */
function StartError({ project, error }: { project: Project; error: unknown }) {
  const { t } = useTranslation();
  const teamSize = hasErrorCode(error, 'TEAM_SIZE_NOT_POSSIBLE');
  const suggestions = teamSize && isApiError(error) ? sizeSuggestions(error.details) : [];
  return (
    <Notice tone="negative" title={t('projectPage.generate.notStarted')}>
      <p>{errorMessage(error)}</p>
      {suggestions.length > 0 && (
        <div>
          <p>{t('projectPage.generate.suggestions')}</p>
          <ul className="ek-suggestions">
            {suggestions.map((s) => (
              <li key={`${s.min}-${s.max}`}>{t('projectPage.generate.suggestion', s)}</li>
            ))}
          </ul>
        </div>
      )}
      {teamSize && (
        <Group>
          <ButtonLink to={`/instructor/projects/${project.id}/edit`} kind="secondary" size="sm">
            {t('projectPage.generate.changeTeamSize')}
          </ButtonLink>
        </Group>
      )}
    </Notice>
  );
}

/** Polls the run. Succeeded: open the draft teams. Failed: say why and offer Generate again. */
function RunProgress({
  project,
  runId,
  onRunChange,
}: {
  project: Project;
  runId: string;
  onRunChange: (runId: string | null) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const run = useGenerationRun(runId);
  const status = run.data?.status;
  const seconds = useElapsedSeconds(run.data?.startedAt);

  useEffect(() => {
    if (status !== 'succeeded' && status !== 'failed') return;
    // The project state moved on (drafted, or back where it was); the lists show it too.
    void queryClient.invalidateQueries({ queryKey: projectKey(project.id), exact: true });
    void queryClient.invalidateQueries({ queryKey: projectsKey, exact: true });
    if (status === 'succeeded') {
      onRunChange(null);
      void navigate(`/instructor/projects/${project.id}/teams`);
    }
  }, [status, project.id, navigate, onRunChange, queryClient]);

  if (status === 'failed') {
    // 8b: the server's code (SOLVER_ERROR, INTERNAL_ERROR); settings and draft are unchanged.
    const failure = new ApiError({ status: 0, code: run.data?.errorCode ?? 'INTERNAL_ERROR' });
    return (
      <GenerateForm
        project={{ ...project, state: project.state === 'generating' ? 'locked' : project.state }}
        onStarted={onRunChange}
        failure={failure}
      />
    );
  }

  return (
    <Stack gap="xs">
      <div className="ek-run" role="status" aria-live="polite">
        <Loader size="sm" aria-hidden="true" />
        <div>
          <p className="ek-run-title">
            {t('projectPage.generate.running.title')}
            {seconds !== null && (
              <span className="ek-run-elapsed">
                {' '}
                {t('projectPage.generate.running.elapsed', { seconds })}
              </span>
            )}
          </p>
          <p>{t('projectPage.generate.running.body')}</p>
          {seconds !== null && seconds >= SLOW_RUN_SECONDS && (
            <p>{t('projectPage.generate.running.slow')}</p>
          )}
        </div>
      </div>
      {run.isError && (
        <Notice tone="caution">
          <p>{t('projectPage.generate.pollError')}</p>
        </Notice>
      )}
    </Stack>
  );
}

/** Seconds since the run started, updated every second while it is shown. */
function useElapsedSeconds(startedAt: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!startedAt) return null;
  const started = Date.parse(startedAt);
  return Number.isNaN(started) ? null : Math.max(0, Math.floor((now - started) / 1000));
}
