import { useQuery } from '@tanstack/react-query';
import { client, unwrap, type Schemas } from '../../api';
import { toDraft, toInput } from './profileForm';

// Project requirements check (D25; Figma frames 12 / 12b): the project's required skills and
// preferred roles next to the student's one profile. Data: GET /projects/{projectId} (student view)
// and GET /profile; a change is saved with PUT /profile, the whole profile with one thing added.

type Level = Schemas['Level'];
type StudentProject = Schemas['ProjectStudentView'];

export const studentProjectKey = (projectId: string) => ['projects', projectId, 'student'] as const;

export function useStudentProject(projectId: string, { enabled = true } = {}) {
  return useQuery({
    queryKey: studentProjectKey(projectId),
    enabled,
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}', { params: { path: { projectId } } }),
      ) as Promise<StudentProject>,
    meta: { silent: true }, // the page shows its own error; the sidebar just has no badge
  });
}

const RANK: Record<Level, number> = { beginner: 1, intermediate: 2, advanced: 3 };

export type SkillStatus = 'covered' | 'below' | 'missing';

export interface SkillRow {
  skillId: string;
  name: string;
  minLevel: Level;
  membersNeeded: number;
  /** The student's own level, null when the skill is not in their profile. */
  yourLevel: Level | null;
  status: SkillStatus;
}

export interface RoleRow {
  roleId: string;
  name: string;
  membersNeeded: number;
  chosen: boolean;
}

export interface RequirementsCheck {
  skills: SkillRow[];
  roles: RoleRow[];
  /** Rows the student could still add or raise: below the level, missing, or a role not chosen. */
  open: number;
}

/** Each requirement on its own row, in the project's order, compared with the live profile. */
export function requirementsCheck(
  project: Pick<StudentProject, 'skillRequirements' | 'roleRequirements'>,
  profile: Pick<Schemas['Profile'], 'skills' | 'roles'>,
): RequirementsCheck {
  const skills = project.skillRequirements.map((req): SkillRow => {
    const yourLevel = profile.skills.find((s) => s.skillId === req.skillId)?.level ?? null;
    const status: SkillStatus =
      yourLevel === null ? 'missing' : RANK[yourLevel] >= RANK[req.minLevel] ? 'covered' : 'below';
    return { ...req, yourLevel, status };
  });
  const roles = project.roleRequirements.map((req): RoleRow => ({
    ...req,
    chosen: profile.roles.some((r) => r.id === req.roleId),
  }));
  const open =
    skills.filter((s) => s.status !== 'covered').length + roles.filter((r) => !r.chosen).length;
  return { skills, roles, open };
}

export type RequirementChange =
  { kind: 'skill'; skillId: string; level: Level } | { kind: 'role'; roleId: string };

/**
 * The PUT /profile body for one change: the saved profile as it is, with the skill added or raised
 * to the level, or the role added. Everything else is sent unchanged.
 */
export function inputWith(
  profile: Schemas['Profile'],
  change: RequirementChange,
): Schemas['ProfileInput'] {
  const draft = toDraft(profile);
  if (change.kind === 'skill') {
    const rest = draft.skills.filter((s) => s.skillId !== change.skillId);
    const had = draft.skills.some((s) => s.skillId === change.skillId);
    draft.skills = had
      ? draft.skills.map((s) => (s.skillId === change.skillId ? { ...s, level: change.level } : s))
      : [...rest, { skillId: change.skillId, level: change.level }];
  } else if (!draft.roleIds.includes(change.roleId)) {
    draft.roleIds = [...draft.roleIds, change.roleId];
  }
  return toInput(draft);
}
