import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { CLASSMATE, db, type MockMyTeam } from './db';

type Schemas = components['schemas'];

// Mock answer for View Assigned Team (REQ-27 – 29; SRS 3.2 "View Assigned Team"):
// GET /projects/{projectId}/my-team, as in docs/api/openapi.yaml. The real endpoint is Liwa's (D16).
//
// Before publication: published=false and every other field empty or null (REQ-27, 2a).
// After publication: the student's current team from the snapshots (REQ-28): Team 3 with Ayla,
// Kerem and Deniz unless a test sets another team. Deniz has no complete profile, so she has no
// skills or roles and is left out of the shared hours (D5).
// Test helpers: publishMyTeam(id) (Approve & Publish), changeMyTeam(id, ...) (Modify Teams, 3b),
// removeMeFrom(id) (removed from the class list before publication: 404, "not available").

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown>>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(status: number, code: Schemas['ErrorCode']): Response {
  return json<Schemas['Error']>({ error: { code } }, status);
}

const DEFAULT_TEAM: MockMyTeam = {
  number: 3,
  memberIds: [CLASSMATE.ayla, CLASSMATE.kerem, CLASSMATE.deniz],
};

const teamOf = (projectId: string): MockMyTeam => db.myTeams[projectId] ?? DEFAULT_TEAM;

/** What Approve & Publish does to the project (REQ-65): the team becomes visible. */
export function publishMyTeam(projectId: string, publishedAt = '2026-12-12T10:00:00Z'): void {
  const item = db.projects.find((p) => p.id === projectId);
  if (item) Object.assign(item, { state: 'published', teamsPublished: true });
  const detail = db.projectDetails[projectId];
  if (detail) Object.assign(detail, { state: 'published', publishedAt });
}

/** Modify Teams after publication (REQ-29, 3b): the student's current team from now on. */
export function changeMyTeam(projectId: string, memberIds: string[], number?: number): void {
  db.myTeams[projectId] = { number: number ?? teamOf(projectId).number, memberIds };
}

/** The student was removed from the class list: the project is no longer theirs (404). */
export function removeMeFrom(projectId: string): void {
  db.projects = db.projects.filter((p) => p.id !== projectId);
}

/** Fictional address from the fictional name, e.g. "Kerem Aydın" -> kerem.aydin@std.medipol.edu.tr. */
function emailOf(fullName: string): string {
  const ascii = fullName
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return `${ascii.split(/\s+/).join('.')}@std.medipol.edu.tr`;
}

/** Slots where every member with a complete profile is free (REQ-28, D5). */
function sharedSlotsOf(slotLists: number[][]): number[] {
  if (slotLists.length === 0) return [];
  const [first, ...rest] = slotLists;
  return first.filter((s) => rest.every((list) => list.includes(s))).sort((a, b) => a - b);
}

function notPublished(): Schemas['MyTeam'] {
  return {
    published: false,
    teamNumber: null,
    members: [],
    sharedHours: null,
    sharedSlots: [],
    publishedAt: null,
  };
}

function myTeam(projectId: string, me: Schemas['User']): Schemas['MyTeam'] {
  const team = teamOf(projectId);
  const others = team.memberIds
    .map((id) => db.classmates.find((c) => c.studentId === id))
    .filter((c) => c !== undefined);
  const profile = db.profile;

  // Only the Teammate fields (REQ-28, SEC-3): never experience, explanations or statuses.
  const members: Schemas['Teammate'][] = [
    {
      studentId: me.id,
      fullName: me.fullName,
      email: me.email,
      skills: profile.skills,
      roles: profile.roles,
      isMe: true,
    },
    ...others.map((c) => ({
      studentId: c.studentId,
      fullName: c.fullName,
      email: emailOf(c.fullName),
      skills: c.skills,
      roles: c.roles,
      isMe: false,
    })),
  ];

  const sharedSlots = sharedSlotsOf([
    ...(profile.isComplete ? [profile.slots] : []),
    ...others.filter((c) => c.complete).map((c) => c.slots),
  ]);

  return {
    published: true,
    teamNumber: team.number,
    members,
    sharedHours: sharedSlots.length,
    sharedSlots,
    publishedAt: db.projectDetails[projectId]?.publishedAt ?? null,
  };
}

export const myTeamHandlers: HttpHandler[] = [
  http.get(api('/projects/:projectId/my-team'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'student') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = db.projects.find((p) => p.id === id);
    if (!project) return error(404, 'NOT_FOUND'); // not on this class list, or removed
    // REQ-27: no team and no draft data before publication (2a).
    if (!project.teamsPublished) return json<Schemas['MyTeam']>(notPublished());
    return json<Schemas['MyTeam']>(myTeam(id, db.session));
  }),
];
