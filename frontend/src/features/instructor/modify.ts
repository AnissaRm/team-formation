import { client, unwrap, type Schemas } from '../../api';
import type { CriterionStatus } from '../../components';
import { metStatus, skillsStatus, type Team, type TeamMember } from './teams';

// Modify Teams (SRS 3.2, REQ-58 – 62; design Figure 4.8). One change at a time: the server previews
// it (nothing saved, REQ-60), then saves it with the revision that was previewed (8a) and an
// Idempotency-Key made when the preview opened, so a repeated save is applied once (7b, REL-2).

export type Operation = Schemas['ChangeOperation'];
export type ChangePreview = Schemas['ChangePreview'];

export function previewChange(projectId: string, operation: Operation, baseRevision: number) {
  return unwrap(
    client.POST('/projects/{projectId}/teams/changes/preview', {
      params: { path: { projectId } },
      body: { operation, baseRevision },
    }),
  );
}

export function saveChange(
  projectId: string,
  operation: Operation,
  baseRevision: number,
  acknowledgeWarnings: boolean,
  idempotencyKey: string,
) {
  return unwrap(
    client.POST('/projects/{projectId}/teams/changes', {
      params: { path: { projectId }, header: { 'Idempotency-Key': idempotencyKey } },
      body: { operation, baseRevision, acknowledgeWarnings },
    }),
  );
}

/** The selected student: in a team, or unplaced (teamId null). */
export interface Selection {
  member: TeamMember;
  teamId: string | null;
}

/**
 * What a click means once a student is selected (step 3): a team of another student swaps them,
 * a team button moves (or places, for an unplaced student). null: nothing to do.
 */
export function operationFor(
  selected: Selection,
  target: { teamId: string; member?: TeamMember },
): Operation | null {
  if (target.member) {
    if (selected.teamId === null || selected.teamId === target.teamId) return null;
    return { type: 'swap', entryIdA: selected.member.entryId, entryIdB: target.member.entryId };
  }
  if (selected.teamId === target.teamId) return null;
  return selected.teamId === null
    ? { type: 'place', entryId: selected.member.entryId, toTeamId: target.teamId }
    : { type: 'move', entryId: selected.member.entryId, toTeamId: target.teamId };
}

/** One preview row per criterion the project uses (team size always). */
export function criterionRows(team: Team): {
  key: 'size' | 'requiredSkills' | 'experience' | 'preferredRoles' | 'sharedHours';
  status: CriterionStatus | 'tooSmall' | 'tooBig';
}[] {
  const e = team.evaluation;
  const rows: ReturnType<typeof criterionRows> = [
    {
      key: 'size',
      status: e.sizeStatus === 'ok' ? 'met' : e.sizeStatus === 'below_min' ? 'tooSmall' : 'tooBig',
    },
  ];
  const skills = skillsStatus(team);
  if (skills) rows.push({ key: 'requiredSkills', status: skills });
  const experience = metStatus(e.experience.status);
  if (experience) rows.push({ key: 'experience', status: experience });
  const roles = metStatus(e.roles.status);
  if (roles) rows.push({ key: 'preferredRoles', status: roles });
  const hours = metStatus(e.sharedHours.status);
  if (hours) rows.push({ key: 'sharedHours', status: hours });
  return rows;
}
