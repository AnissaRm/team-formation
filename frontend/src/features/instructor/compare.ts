import { useQuery } from '@tanstack/react-query';
import { client, hasErrorCode, unwrap, type Schemas } from '../../api';

// Compare Alternative Configurations (SRS 3.2, REQ-51 – 54; Figma frame 25). Two alternatives of
// the draft come from a run polled like Generate Teams (GET /generation-runs/{runId}); the page
// shows each criterion on its own, never a combined score (REQ-52), and replaces the draft only
// after the instructor confirms (REQ-53).

export type Alternatives = Schemas['Alternatives'];
export type Summary = Schemas['ConfigurationSummary'];

export const alternativesKey = (projectId: string) =>
  ['projects', projectId, 'alternatives'] as const;
export const alternativeKey = (projectId: string, configId: string) =>
  ['projects', projectId, 'alternatives', configId] as const;

export function useAlternatives(projectId: string, enabled = true) {
  return useQuery({
    queryKey: alternativesKey(projectId),
    queryFn: () =>
      unwrap(client.GET('/projects/{projectId}/alternatives', { params: { path: { projectId } } })),
    enabled,
    retry: (count, error) => !hasErrorCode(error, 'NO_DRAFT') && count < 2,
    meta: { silent: true },
  });
}

export function useAlternative(projectId: string, configId: string | null) {
  return useQuery({
    queryKey: alternativeKey(projectId, configId ?? ''),
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}/alternatives/{configId}', {
          params: { path: { projectId, configId: configId! } },
        }),
      ),
    enabled: configId !== null,
    meta: { silent: true },
  });
}

export function startAlternatives(projectId: string) {
  return unwrap(
    client.POST('/projects/{projectId}/alternative-runs', { params: { path: { projectId } } }),
  );
}

export function selectAlternative(projectId: string, configId: string) {
  return unwrap(
    client.POST('/projects/{projectId}/alternatives/{configId}/select', {
      params: { path: { projectId, configId } },
      body: { confirmReplace: true },
    }),
  );
}

export type Row = 'requiredSkills' | 'experience' | 'preferredRoles' | 'sharedHours';

/** The rows of the comparison: skills always, the others only when the project uses them. */
export function comparisonRows(draft: Summary): Row[] {
  const rows: Row[] = ['requiredSkills'];
  if (draft.experience) rows.push('experience');
  if (draft.preferredRoles) rows.push('preferredRoles');
  rows.push('sharedHours');
  return rows;
}

/** Teams that meet a criterion, compared with the draft: +2, -1, 0. null for skills (counts instead). */
export function metDelta(row: Row, option: Summary, draft: Summary): number | null {
  if (row === 'requiredSkills') return null;
  const a = option[row];
  const b = draft[row];
  return a && b ? a.met - b.met : null;
}
