import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, MOCK_STUDENT, nextId } from './db';

type Schemas = components['schemas'];

// Mock answers for the teams of a project (GET /projects/{id}/teams, REQ-45 – 50) until the real
// endpoint (Anissa, PR #50) is merged. The statuses here are made up but always consistent: each
// team's evaluation follows the shape of TeamEvaluation and the summary is counted the way
// backend/app/modules/evaluation (service.summarize) counts it. The real rules run on the server.
//
// Test values:
//   a successful generation run stores a draft built by buildConfiguration();
//   when the class list has fewer entries than counts.students (the seeded projects have none),
//   the missing members are made up; every 7th made-up member has no profile.

const api = (path: string) => `*/api/v1${path}`;

const FIRST = ['Aya', 'Yassine', 'Nour', 'Omar', 'Malek', 'Ines', 'Samar', 'Hedi', 'Lina', 'Rim'];
const LAST = ['Kaya', 'Demir', 'Şahin', 'Yıldız', 'Aydın', 'Öztürk', 'Arslan', 'Doğan'];

function member(index: number): Schemas['TeamMember'] {
  const first = FIRST[index % FIRST.length];
  const last = LAST[Math.floor(index / FIRST.length) % LAST.length];
  const incomplete = index % 7 === 6;
  return {
    entryId: nextId(),
    studentId: incomplete ? null : nextId(),
    fullName: incomplete ? null : `${first} ${last}`,
    email: `${first.toLowerCase()}.${index + 1}@std.medipol.edu.tr`,
    profileIncomplete: incomplete,
  };
}

export function asTeamMember(entry: Schemas['ClassListEntry']): Schemas['TeamMember'] {
  return {
    entryId: entry.id,
    studentId: entry.registered ? nextId() : null,
    fullName: entry.fullName,
    email: entry.email,
    profileIncomplete: entry.profileStatus !== 'complete',
  };
}

function evaluate(
  project: Schemas['ProjectInstructorView'],
  members: Schemas['TeamMember'][],
  i: number,
): Schemas['TeamEvaluation'] {
  const size = members.length;
  const skills: Schemas['SkillResult'][] = project.skillRequirements.map((req, j) => {
    const status: Schemas['SkillStatus'] =
      (i + j) % 7 === 5 ? 'missing' : (i + j) % 4 === 1 ? 'weak' : 'covered';
    const qualified =
      status === 'covered' ? req.membersNeeded : status === 'weak' ? req.membersNeeded - 1 : 0;
    return {
      skillId: req.skillId,
      name: req.name,
      minLevel: req.minLevel,
      membersNeeded: req.membersNeeded,
      membersQualified: Math.max(qualified, 0),
      membersWithSkill: status === 'missing' ? 0 : Math.max(qualified, 1),
      status,
    };
  });
  const roleItems: Schemas['RoleItemResult'][] = project.roleRequirements.map((req, j) => {
    const met = (i + j) % 3 !== 1;
    return {
      roleId: req.roleId,
      name: req.name,
      membersNeeded: req.membersNeeded,
      membersWithRole: met ? req.membersNeeded : req.membersNeeded - 1,
      met,
    };
  });
  const hours = [5, 2, 6, 3, 4][i % 5];
  const experienced = i % 4 === 3 ? 0 : 1;
  return {
    size,
    sizeStatus:
      size < project.minTeamSize ? 'below_min' : size > project.maxTeamSize ? 'above_max' : 'ok',
    skills,
    experience: {
      status: !project.experienceRequired ? 'not_applicable' : experienced > 0 ? 'met' : 'not_met',
      experiencedCount: experienced,
    },
    roles: {
      status:
        roleItems.length === 0
          ? 'not_applicable'
          : roleItems.every((r) => r.met)
            ? 'met'
            : 'not_met',
      items: roleItems,
    },
    sharedHours: {
      status: hours >= project.minSharedHours ? 'met' : 'not_met',
      hours,
      minimum: project.minSharedHours,
      slots: Array.from({ length: hours }, (_, h) => 9 + h), // Monday from 09:00
    },
    incompleteEntryIds: members.filter((m) => m.profileIncomplete).map((m) => m.entryId),
  };
}

/**
 * A team's evaluation after Modify Teams changed its members. The made-up statuses shift with the
 * members, so a preview shows a visible difference; the size status is always the real one.
 */
export function evaluateTeam(
  project: Schemas['ProjectInstructorView'],
  teamNumber: number,
  members: Schemas['TeamMember'][],
): Schemas['TeamEvaluation'] {
  const seed = members.reduce((n, m) => n + m.email.length, 0);
  return evaluate(project, members, teamNumber - 1 + seed);
}

/** service.summarize(): skills per team and requirement, the rest per team (REQ-52). */
export function summarize(
  project: Schemas['ProjectInstructorView'],
  teams: Schemas['Team'][],
): Schemas['ConfigurationSummary'] {
  const skills = teams.flatMap((t) => t.evaluation.skills.map((s) => s.status));
  const count = (status: Schemas['SkillStatus']) => skills.filter((s) => s === status).length;
  const met = (pick: (e: Schemas['TeamEvaluation']) => Schemas['CriterionStatus']) => ({
    met: teams.filter((t) => pick(t.evaluation) === 'met').length,
    total: teams.length,
  });
  return {
    requiredSkills: { covered: count('covered'), weak: count('weak'), missing: count('missing') },
    experience: project.experienceRequired ? met((e) => e.experience.status) : null,
    preferredRoles: project.roleRequirements.length > 0 ? met((e) => e.roles.status) : null,
    sharedHours: met((e) => e.sharedHours.status),
    profileIncompleteCount: teams.reduce((n, t) => n + t.evaluation.incompleteEntryIds.length, 0),
  };
}

/** Rebuilds the evaluations and the summary after members moved (class list changes). */
export function refreshConfiguration(projectId: string) {
  const project = db.projectDetails[projectId];
  const config = db.configurations[projectId];
  if (!project || !config) return;
  config.teams = config.teams.map((team, i) => ({
    ...team,
    evaluation: evaluate(project, team.members, i),
  }));
  config.summary = summarize(project, config.teams);
  config.revision += 1; // D34: every change to a configuration is revision + 1
}

/** A draft that places every student on the class list in exactly one team (REQ-44, 45). */
export function buildConfiguration(projectId: string): Schemas['Configuration'] {
  const project = db.projectDetails[projectId];
  const entries = (db.classLists[projectId] ?? []).map(asTeamMember);
  const total = Math.max(project.counts.students, entries.length);
  const members = [
    ...entries,
    ...Array.from({ length: total - entries.length }, (_, i) => member(i)),
  ];
  const teamCount = Math.max(1, Math.ceil(members.length / project.maxTeamSize));
  const groups: Schemas['TeamMember'][][] = Array.from({ length: teamCount }, () => []);
  members.forEach((m, i) => groups[i % teamCount].push(m));
  const teams: Schemas['Team'][] = groups.map((group, i) => ({
    id: nextId(),
    number: i + 1,
    members: group,
    evaluation: evaluate(project, group, i),
  }));
  return {
    configurationId: nextId(),
    kind: 'draft',
    // D34: a new draft replaces the old one as its next revision, the first is 1.
    revision: (db.configurations[projectId]?.revision ?? 0) + 1,
    teams,
    summary: summarize(project, teams),
    unplacedEntries: [],
    createdAt: new Date().toISOString(),
  };
}

function json<T extends Record<string, unknown>>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

export const teamHandlers: HttpHandler[] = [
  http.get(api('/projects/:projectId/teams'), ({ params }) => {
    const fail = (status: number, code: Schemas['ErrorCode']) =>
      json<Schemas['Error']>({ error: { code } }, status);
    if (!db.session) return fail(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return fail(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = db.projectDetails[id];
    if (!project) return fail(404, 'NOT_FOUND');
    const config = db.configurations[id];
    if (!config) return fail(409, 'NO_DRAFT');
    const kind = project.state === 'published' ? 'published' : config.kind;
    return json<Schemas['Configuration']>({ ...config, kind });
  }),
  // Team details (REQ-55 – 57): the explanation of one team, as keys + params (contract
  // ExplanationItem); the texts are in i18n/<lang>/explanation.json. Instructor only.
  http.get(api('/projects/:projectId/teams/:teamId/explanation'), ({ params }) => {
    const fail = (status: number, code: Schemas['ErrorCode']) =>
      json<Schemas['Error']>({ error: { code } }, status);
    if (!db.session) return fail(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return fail(403, 'FORBIDDEN');
    const projectId = String(params.projectId);
    if (!db.projectDetails[projectId]) return fail(404, 'NOT_FOUND');
    const team = db.configurations[projectId]?.teams.find((t) => t.id === String(params.teamId));
    if (!team) return fail(404, 'NOT_FOUND');
    return json<Schemas['TeamExplanation']>(explain(team));
  }),
];

/** The explanation items of a team, in the evaluation README's order. */
export function explain(team: Schemas['Team']): Schemas['TeamExplanation'] {
  const e = team.evaluation;
  const items: Schemas['ExplanationItem'][] = [
    ...e.skills.map((s) => ({
      key: `explanation.skill.${s.status}`,
      params: {
        skillId: s.skillId,
        minLevel: s.minLevel,
        membersNeeded: s.membersNeeded,
        membersQualified: s.membersQualified,
        membersWithSkill: s.membersWithSkill,
      },
    })),
    ...(e.experience.status === 'not_applicable'
      ? []
      : [
          {
            key: `explanation.experience.${e.experience.status}`,
            params: { experiencedCount: e.experience.experiencedCount },
          },
        ]),
    ...e.roles.items.map((r) => ({
      key: `explanation.role.${r.met ? 'met' : 'not_met'}`,
      params: {
        roleId: r.roleId,
        membersNeeded: r.membersNeeded,
        membersWithRole: r.membersWithRole,
      },
    })),
    {
      key: `explanation.sharedHours.${e.sharedHours.status === 'met' ? 'met' : 'not_met'}`,
      params: { hours: e.sharedHours.hours, minimum: e.sharedHours.minimum },
    },
    ...(e.incompleteEntryIds.length > 0
      ? [{ key: 'explanation.profile.incomplete', params: { count: e.incompleteEntryIds.length } }]
      : []),
  ];
  return {
    teamId: team.id,
    teamNumber: team.number,
    members: team.members.map(explainedMember),
    items,
    evaluation: e,
  };
}

/** The profile saved at the lock: the demo accounts' profiles; nobody else has one in the mock. */
function explainedMember(m: Schemas['TeamMember']): Schemas['ExplainedMember'] {
  const account = db.accounts[m.email];
  const profile =
    account?.id === MOCK_STUDENT.id && db.profile.isComplete
      ? {
          skills: db.profile.skills,
          roles: db.profile.roles,
          hasExperience: db.profile.hasExperience,
        }
      : (() => {
          const c = db.classmates.find((p) => p.studentId === account?.id && p.complete);
          return c ? { skills: c.skills, roles: c.roles, hasExperience: false } : null;
        })();
  return {
    entryId: m.entryId,
    fullName: m.fullName ?? account?.fullName ?? null,
    skills: profile?.skills ?? [],
    roles: profile?.roles ?? [],
    hasExperience: profile?.hasExperience ?? null,
    profileIncomplete: profile === null,
  };
}
