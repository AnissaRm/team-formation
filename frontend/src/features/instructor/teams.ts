import { useQuery } from '@tanstack/react-query';
import { client, hasErrorCode, unwrap, type Schemas } from '../../api';
import type { CriterionStatus } from '../../components';

// Draft or published teams of a project (GET /projects/{id}/teams, REQ-45, 47, 50). Every status
// comes from the server's TeamEvaluation (REQ-46); this file only reads and counts them, it never
// evaluates a team itself. NO_DRAFT (409) means no teams yet.

export type Configuration = Schemas['Configuration'];
export type Team = Schemas['Team'];
export type TeamMember = Schemas['TeamMember'];

/**
 * The screens this page links to. A button shows only once its page is built, so nobody
 * lands on a placeholder (review note on #54). Turn one on in the PR that adds the page.
 */
export const linkedScreens = {
  compare: false, // REQ-51 – 54
  modify: false, // REQ-58 – 62
  teamDetails: false, // REQ-55 – 57
} as const;

export const teamsKey = (projectId: string) => ['projects', projectId, 'teams'] as const;

export function useTeams(projectId: string) {
  return useQuery({
    queryKey: teamsKey(projectId),
    queryFn: () =>
      unwrap(client.GET('/projects/{projectId}/teams', { params: { path: { projectId } } })),
    // NO_DRAFT is an answer, not a failure: the page shows "generate first" without retrying.
    retry: (count, error) => !hasErrorCode(error, 'NO_DRAFT') && count < 2,
    meta: { silent: true },
  });
}

/** One status for all required skills of a team: the worst one. null when no skill is required. */
export function skillsStatus(
  team: Team,
): Extract<CriterionStatus, 'covered' | 'weak' | 'missing'> | null {
  const statuses = team.evaluation.skills.map((s) => s.status);
  if (statuses.length === 0) return null;
  if (statuses.includes('missing')) return 'missing';
  if (statuses.includes('weak')) return 'weak';
  return 'covered';
}

/** met / not_met as the shared component's status; null when the criterion is not used. */
export function metStatus(
  status: Schemas['CriterionStatus'],
): Extract<CriterionStatus, 'met' | 'notMet'> | null {
  if (status === 'not_applicable') return null;
  return status === 'met' ? 'met' : 'notMet';
}

/** False when the project requires no skills: the tile then says "Not set for this project". */
export function hasSkillCounts(counts: Schemas['ConfigurationSummary']['requiredSkills']): boolean {
  return counts.covered + counts.weak + counts.missing > 0;
}

/** "of 4" or "of 4–5", from the actual team sizes. */
export function sizeRange(teams: readonly Team[]): { min: number; max: number } | null {
  if (teams.length === 0) return null;
  const sizes = teams.map((team) => team.members.length);
  return { min: Math.min(...sizes), max: Math.max(...sizes) };
}

/** The row edge of Figma frame 23: red when a criterion is missed, amber when weak or off-size. */
export function rowTone(team: Team): 'negative' | 'caution' | null {
  const e = team.evaluation;
  const skills = skillsStatus(team);
  if (
    skills === 'missing' ||
    e.experience.status === 'not_met' ||
    e.roles.status === 'not_met' ||
    e.sharedHours.status === 'not_met'
  )
    return 'negative';
  if (skills === 'weak' || e.sizeStatus !== 'ok') return 'caution';
  return null;
}

/** First name for the members column; the address when the student has no account yet. */
export function shortName(member: TeamMember): string {
  if (member.fullName) return member.fullName.split(/\s+/)[0];
  return member.email.split('@')[0];
}
