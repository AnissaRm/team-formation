import { useQuery } from '@tanstack/react-query';
import { client, hasErrorCode, unwrap, type Schemas } from '../../api';

// Approve & Publish Teams (SRS 3.2, REQ-63 – 66; design Figure 4.9). The server decides what blocks
// publication and what is a warning (GET /projects/{id}/publication-check); this file only groups
// and reads those answers. POST /projects/{id}/publish sends back the revision that was reviewed.

export type PublicationCheck = Schemas['PublicationCheck'];
export type Warning = Schemas['Warning'];
export type BlockingProblem = Schemas['BlockingProblem'];

export const publicationKey = (projectId: string) =>
  ['projects', projectId, 'publication-check'] as const;

export function usePublicationCheck(projectId: string, enabled = true) {
  return useQuery({
    queryKey: publicationKey(projectId),
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}/publication-check', {
          params: { path: { projectId } },
        }),
      ),
    enabled,
    // NO_DRAFT is an answer (2a), not a failure to retry.
    retry: (count, error) => !hasErrorCode(error, 'NO_DRAFT') && count < 2,
    meta: { silent: true },
  });
}

export function publishTeams(
  projectId: string,
  baseRevision: number,
  acknowledgeWarnings: boolean,
) {
  return unwrap(
    client.POST('/projects/{projectId}/publish', {
      params: { path: { projectId } },
      body: { baseRevision, acknowledgeWarnings },
    }),
  );
}

/** "Every student is in exactly one team" covers unplaced and in_two_teams (REQ-63). */
export const placementKinds: readonly BlockingProblem['kind'][] = ['unplaced', 'in_two_teams'];

export function blockingOfKind(
  check: PublicationCheck,
  kinds: readonly BlockingProblem['kind'][],
): BlockingProblem[] {
  return check.blocking.filter((b) => kinds.includes(b.kind));
}

/** The warnings of one team together, in team order; project-wide ones (teamId null) last. */
export function warningsByTeam(
  warnings: readonly Warning[],
): { teamId: string | null; teamNumber: number | null; warnings: Warning[] }[] {
  const groups = new Map<
    string,
    { teamId: string | null; teamNumber: number | null; warnings: Warning[] }
  >();
  for (const w of warnings) {
    const key = w.teamId ?? '';
    const group = groups.get(key) ?? { teamId: w.teamId, teamNumber: w.teamNumber, warnings: [] };
    group.warnings.push(w);
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) => (a.teamNumber ?? Number.MAX_SAFE_INTEGER) - (b.teamNumber ?? Number.MAX_SAFE_INTEGER),
  );
}

/** Distinct students placed in the teams; a student in two teams counts once. */
export function placedCount(teams: readonly Schemas['Team'][]): number {
  return new Set(teams.flatMap((t) => t.members.map((m) => m.entryId))).size;
}

export const nameOf = (p: { fullName: string | null; email: string }) => p.fullName ?? p.email;
