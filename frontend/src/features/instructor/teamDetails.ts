import { useQuery } from '@tanstack/react-query';
import { client, isApiError, unwrap } from '../../api';
import type { ExplanationLine } from './explanation';

// Team details (REQ-55 – 57): GET /projects/{id}/teams/{teamId}/explanation, instructor only.

export const explanationKey = (projectId: string, teamId: string) =>
  ['projects', projectId, 'teams', teamId, 'explanation'] as const;

export function useTeamExplanation(projectId: string, teamId: string) {
  return useQuery({
    queryKey: explanationKey(projectId, teamId),
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}/teams/{teamId}/explanation', {
          params: { path: { projectId, teamId } },
        }),
      ),
    // 404: not this instructor's team, or a team of a replaced draft: no retry.
    retry: (count, error) => !(isApiError(error) && error.status === 404) && count < 2,
    meta: { silent: true },
  });
}

/** "1 criterion met · 1 weak · 2 not met": the explanation's own statuses, never a score. */
export function statusCounts(lines: readonly ExplanationLine[]) {
  const count = (statuses: string[]) =>
    lines.filter((l) => l.status && statuses.includes(l.status)).length;
  return {
    met: count(['covered', 'met']),
    weak: count(['weak']),
    notMet: count(['missing', 'notMet']),
  };
}
