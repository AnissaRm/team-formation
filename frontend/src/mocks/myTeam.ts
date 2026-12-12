import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { CLASSMATE, db, MOCK_STUDENT, type MockMyTeam } from './db';

type Schemas = components['schemas'];

// Mock answer for View Assigned Team (REQ-27 – 29; SRS 3.2 "View Assigned Team"):
// GET /projects/{projectId}/my-team, as in docs/api/openapi.yaml. The real endpoint is Liwa's (D16).
//
// Before publication: published=false and every other field empty or null (REQ-27, 2a).
// After publication: the student's current team (REQ-28), found in this order:
//  1. a team set with changeMyTeam() (tests);
//  2. the team of the published configuration (db.configurations: Generate, Modify, Publish) that
//     lists the signed-in account's email, so each demo student sees their own team (E2E-7) and a
//     change in Modify Teams shows at once (3b);
//  3. otherwise Team 3 with Ayla, Kerem and Deniz.
// A published configuration that lists the student in no team (e.g. added to the class list after
// publication, not placed yet): published=true, teamNumber null, no members (Liwa's endpoint, #97).
// Members come in class-list order, as from the endpoint; the page puts "You" first.
// Skills, roles and slots come from the person's profile: the demo student's own (db.profile),
// the demo classmates' and seeded classmates'. An incomplete profile, or no account, gives empty
// skills and roles and is left out of the shared hours (D5). Skills and roles are sorted by name.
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

interface Person {
  studentId: string | null;
  fullName: string | null;
  email: string;
  skills: Schemas['SkillLevel'][];
  roles: Schemas['TeamRole'][];
  /** null: no complete profile, left out of the shared hours (D5). */
  slots: number[] | null;
}

/** Skills, roles and slots of a student account; empty when they have no profile. */
function profileOf(studentId: string | null): Pick<Person, 'skills' | 'roles' | 'slots'> {
  if (studentId === MOCK_STUDENT.id) {
    const p = db.profile;
    return p.isComplete ? { skills: p.skills, roles: p.roles, slots: p.slots } : NO_PROFILE;
  }
  const c = db.classmates.find((m) => m.studentId === studentId);
  return c?.complete ? { skills: c.skills, roles: c.roles, slots: c.slots } : NO_PROFILE;
}

/** Incomplete profile or no account: what the endpoint's snapshot gives (D5). */
const NO_PROFILE: Pick<Person, 'skills' | 'roles' | 'slots'> = {
  skills: [],
  roles: [],
  slots: null,
};

/** By name, case ignored, as the endpoint sorts (Python casefold, code-point order). */
function byName<T extends { name: string }>(items: T[]): T[] {
  const key = (x: T) => x.name.toLowerCase();
  return [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A member of a published team, by email: the account behind it, if there is one. */
function personFromMember(member: Schemas['TeamMember'], me: Schemas['User']): Person {
  const account = sameEmail(member.email, me.email) ? me : db.accounts[member.email.toLowerCase()];
  const studentId = account?.id ?? member.studentId;
  return {
    studentId,
    fullName: account?.fullName ?? member.fullName,
    email: member.email,
    ...(account ? profileOf(account.id) : NO_PROFILE),
  };
}

/** Number and people of the signed-in student's current team (see the order above); null: not placed. */
function currentTeam(
  projectId: string,
  me: Schemas['User'],
): { number: number; people: Person[] } | null {
  const meAsPerson: Person = {
    studentId: me.id,
    fullName: me.fullName,
    email: me.email,
    ...profileOf(me.id),
  };
  const set = db.myTeams[projectId];
  const config = db.configurations[projectId];
  const published = config?.teams.find((t) => t.members.some((m) => sameEmail(m.email, me.email)));
  if (!set && config && !published) return null; // in the published set, but on no team
  if (!set && published) {
    const people = published.members.map((m) => personFromMember(m, me));
    return { number: published.number, people };
  }
  const team = set ?? DEFAULT_TEAM;
  const others = team.memberIds
    .map((id) => db.classmates.find((c) => c.studentId === id))
    .filter((c) => c !== undefined)
    .map((c) => ({
      studentId: c.studentId,
      fullName: c.fullName,
      email: emailOf(c.fullName),
      ...profileOf(c.studentId),
    }));
  // The seeded team has no class-list order: the student after the classmates, so the page's
  // "You first" is exercised.
  return { number: team.number, people: [...others, meAsPerson] };
}

function myTeam(projectId: string, me: Schemas['User']): Schemas['MyTeam'] {
  const publishedAt = db.projectDetails[projectId]?.publishedAt ?? null;
  const team = currentTeam(projectId, me);
  // Published, but not placed on a team yet (#97).
  if (!team) return { ...notPublished(), published: true, publishedAt };
  const isMe = (p: Person) => sameEmail(p.email, me.email);

  // Only the Teammate fields (REQ-28, SEC-3): never experience, explanations or statuses.
  const members: Schemas['Teammate'][] = team.people.map((p) => ({
    studentId: p.studentId,
    fullName: p.fullName,
    email: p.email,
    skills: byName(p.skills),
    roles: byName(p.roles),
    isMe: isMe(p),
  }));
  const sharedSlots = sharedSlotsOf(team.people.map((p) => p.slots).filter((s) => s !== null));

  return {
    published: true,
    teamNumber: team.number,
    members,
    sharedHours: sharedSlots.length,
    sharedSlots,
    publishedAt,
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
