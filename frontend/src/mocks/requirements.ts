import type { Schemas } from '../api';
import { db } from './db';

// Project requirements check (D25): the student view of GET /projects/{projectId} already returns
// the project's skillRequirements and roleRequirements (src/mocks/projects.ts). Saving goes through
// PUT /profile (src/mocks/handlers.ts). This helper sets a project's requirements for a test or a
// demo; the seed gives the open project (901) and the locked one (902) their own.

/** Replaces a project's required skills and preferred roles; names come from the shared lists. */
export function setRequirements(
  projectId: string,
  skills: { skillId: string; minLevel: Schemas['Level']; membersNeeded?: number }[],
  roles: { roleId: string; membersNeeded?: number }[] = [],
): void {
  const detail = db.projectDetails[projectId];
  if (!detail) throw new Error(`No mock project ${projectId}`);
  detail.skillRequirements = skills.map(({ skillId, minLevel, membersNeeded = 1 }) => ({
    skillId,
    name: db.skills.find((s) => s.id === skillId)?.name ?? skillId,
    minLevel,
    membersNeeded,
  }));
  detail.roleRequirements = roles.map(({ roleId, membersNeeded = 1 }) => ({
    roleId,
    name: db.teamRoles.find((r) => r.id === roleId)?.name ?? roleId,
    membersNeeded,
  }));
}
