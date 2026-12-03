import { useQuery } from '@tanstack/react-query';
import { client, unwrap, type Schemas } from '../../api';

// Generate Teams (SRS 3.2, REQ-41 – 50, PERF-2, SDS sequence diagram 1): POST starts a run and
// answers 202 with its id at once; the page polls GET /generation-runs/{runId} until the run has
// succeeded or failed. Contract: docs/api/openapi.yaml, tag Generation.

/** How often the page asks for the run status. Tests make it shorter. */
export const generationPolling = { intervalMs: 2000 };

/** A run that is still running after this long gets a "taking longer than usual" line (PERF-2: 60 s). */
export const SLOW_RUN_SECONDS = 75;

export const runKey = (runId: string) => ['generation-runs', runId] as const;

export type Importance = Schemas['CriterionImportance'];
export const CRITERIA = [
  'requiredSkills',
  'experience',
  'preferredRoles',
  'sharedHours',
] as const satisfies (keyof Importance)[];
export const IMPORTANCE_LEVELS = [
  'low',
  'normal',
  'high',
] as const satisfies Schemas['Importance'][];

/** POST /projects/{id}/generation-runs. confirmReplace is true only after the 5a confirmation. */
export function startGeneration(
  projectId: string,
  importance: Importance,
  confirmReplace: boolean,
) {
  return unwrap(
    client.POST('/projects/{projectId}/generation-runs', {
      params: { path: { projectId } },
      body: { importance, confirmReplace },
    }),
  );
}

/** Polls one run until it is no longer running. Nothing is fetched while runId is null. */
export function useGenerationRun(runId: string | null) {
  return useQuery({
    queryKey: runKey(runId ?? ''),
    queryFn: () =>
      unwrap(client.GET('/generation-runs/{runId}', { params: { path: { runId: runId! } } })),
    enabled: runId !== null,
    meta: { silent: true }, // the panel shows its own line when a poll fails, and keeps polling
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'running' || query.state.data === undefined
        ? generationPolling.intervalMs
        : false,
    refetchIntervalInBackground: true,
  });
}

/** TEAM_SIZE_NOT_POSSIBLE details.suggestions (D4): the ranges that would work, if the server sent any. */
export function sizeSuggestions(details: Record<string, unknown>): { min: number; max: number }[] {
  const list = Array.isArray(details.suggestions) ? details.suggestions : [];
  return list.filter(
    (s): s is { min: number; max: number } =>
      typeof s === 'object' &&
      s !== null &&
      typeof (s as { min?: unknown }).min === 'number' &&
      typeof (s as { max?: unknown }).max === 'number',
  );
}
