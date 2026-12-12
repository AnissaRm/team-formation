import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { isGridSlot } from '../components/availability';
import { db, MOCK_INSTRUCTOR, MOCK_STUDENT, nextId } from './db';
import { generationHandlers } from './generation';
import { projectHandlers } from './projects';
import { teammateHandlers } from './teammates';
import { myTeamHandlers } from './myTeam';
import { teamHandlers } from './teams';
import { publicationHandlers } from './publication';
import { teamChangeHandlers } from './teamChanges';
import { alternativeHandlers } from './alternatives';
import { clockHandlers } from './clock';

type Schemas = components['schemas'];

// Mock answers for the endpoints the scaffold uses. Each owner adds handlers for the endpoints
// of their screens here (or in a new file spread into `handlers`), typed with the generated
// schema types, until the real endpoint is merged. Behaviour follows docs/api/openapi.yaml.
// Anything not handled here is logged by the mock server as "unhandled".
//
// Test values (the real back end decides these on its own):
//   login:   password "wrong" -> INVALID_CREDENTIALS; email starting "unverified@" -> ACCOUNT_NOT_VERIFIED;
//            otherwise the role comes from the email domain (@std.medipol.edu.tr / @medipol.edu.tr).
//   verify (204) / reset-password (204): token "valid" works, any other token -> TOKEN_INVALID_OR_EXPIRED.

const api = (path: string) => `*/api/v1${path}`;

// Every body is checked against the generated schema type: json<Schemas['User']>(...).
// The explicit return type lets one handler answer with different bodies (success or error).
function json<T extends Record<string, unknown> | unknown[]>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function empty(status: number): Response {
  return new HttpResponse(null, { status });
}

function error(
  status: number,
  code: Schemas['ErrorCode'],
  extra: {
    details?: Record<string, unknown>;
    fields?: Record<string, Schemas['FieldProblem']>;
  } = {},
): Response {
  return json<Schemas['Error']>({ error: { code, ...extra } }, status);
}

const unauthenticated = () => error(401, 'NOT_AUTHENTICATED');

/** The signed-in person's notifications: the seeded ones, plus those addressed to their email. */
function visibleNotifications(): Schemas['Notification'][] {
  const email = db.session?.email.toLowerCase();
  return db.notifications.filter((n) => {
    const recipient = db.notificationRecipients[n.id];
    return recipient === undefined || recipient === email;
  });
}

// The contract: every state-changing request carries X-Requested-With: fetch.
// The mock enforces it, so a client that forgets the header fails here as it would on the server.
function missingCsrfHeader(request: Request): boolean {
  return request.headers.get('X-Requested-With') !== 'fetch';
}

const STUDENT_DOMAIN = '@std.medipol.edu.tr';
const INSTRUCTOR_DOMAIN = '@medipol.edu.tr';

function roleOf(email: string): Schemas['Role'] | null {
  const lower = email.trim().toLowerCase();
  if (lower.endsWith(STUDENT_DOMAIN)) return 'student';
  if (lower.endsWith(INSTRUCTOR_DOMAIN)) return 'instructor';
  return null;
}

const LEVELS: Schemas['Level'][] = ['beginner', 'intermediate', 'advanced'];

/** PUT /profile rules from the contract (ProfileInput). Field name -> problem code; empty = valid. */
function profileProblems(
  body: Partial<Schemas['ProfileInput']>,
): Record<string, Schemas['FieldProblem']> {
  const problems: Record<string, Schemas['FieldProblem']> = {};
  const skills = Array.isArray(body.skills) ? body.skills : [];
  const skillIds = skills.map((s) => s.skillId);
  if (skills.length === 0) problems.skills = 'REQUIRED';
  else if (new Set(skillIds).size !== skillIds.length) problems.skills = 'DUPLICATE';
  else if (
    skills.some((s) => !db.skills.some((k) => k.id === s.skillId) || !LEVELS.includes(s.level))
  )
    problems.skills = 'NOT_IN_LIST';
  const roleIds = Array.isArray(body.roleIds) ? body.roleIds : [];
  if (roleIds.length === 0) problems.roleIds = 'REQUIRED';
  else if (new Set(roleIds).size !== roleIds.length) problems.roleIds = 'DUPLICATE';
  else if (roleIds.some((id) => !db.teamRoles.some((r) => r.id === id)))
    problems.roleIds = 'NOT_IN_LIST';
  if (typeof body.hasExperience !== 'boolean') problems.hasExperience = 'REQUIRED';
  const slots = Array.isArray(body.slots) ? body.slots : [];
  if (slots.length === 0) problems.slots = 'REQUIRED';
  else if (new Set(slots).size !== slots.length) problems.slots = 'DUPLICATE';
  else if (!slots.every(isGridSlot)) problems.slots = 'OUT_OF_RANGE';
  if (typeof body.workingPreferences === 'string' && body.workingPreferences.length > 1000)
    problems.workingPreferences = 'TOO_LONG';
  return problems;
}

export const handlers: HttpHandler[] = [
  ...clockHandlers,
  // --- Accounts ---------------------------------------------------------------------------
  http.post(api('/auth/register'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['RegisterRequest'];
    if (!body.fullName?.trim() || !body.email || (body.password ?? '').length < 8) {
      return error(422, 'VALIDATION_ERROR', {
        fields: {
          ...(!body.fullName?.trim() && { fullName: 'REQUIRED' as const }),
          ...(!body.email && { email: 'REQUIRED' as const }),
          ...((body.password ?? '').length < 8 && { password: 'TOO_SHORT' as const }),
        },
      });
    }
    // Contract: a non-Medipol address is 422 with fields.email; 409 is only EMAIL_ALREADY_REGISTERED.
    if (!roleOf(body.email)) {
      return error(422, 'EMAIL_DOMAIN_NOT_ALLOWED', { fields: { email: 'INVALID_EMAIL' } });
    }
    if ([MOCK_STUDENT.email, MOCK_INSTRUCTOR.email].includes(body.email.toLowerCase())) {
      return error(409, 'EMAIL_ALREADY_REGISTERED');
    }
    return json<Schemas['RegisterResponse']>({ email: body.email, status: 'pending' }, 201);
  }),

  http.post(api('/auth/verify'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['TokenRequest'];
    if (body.token !== 'valid') return error(409, 'TOKEN_INVALID_OR_EXPIRED');
    return empty(204); // account active; no session is created, the Log In page comes next
  }),

  http.post(api('/auth/resend-verification'), ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    return empty(202);
  }),

  http.post(api('/auth/login'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['LoginRequest'];
    const role = roleOf(body.email ?? '');
    if (!role || body.password === 'wrong') return error(401, 'INVALID_CREDENTIALS');
    if (body.email.toLowerCase().startsWith('unverified@'))
      return error(403, 'ACCOUNT_NOT_VERIFIED');
    const email = body.email.trim().toLowerCase();
    // A seeded demo account becomes that person (E2E-4: several students in one browser page).
    const account = db.accounts[email];
    const base = role === 'student' ? MOCK_STUDENT : MOCK_INSTRUCTOR;
    db.session = account ? { ...account } : { ...base, email };
    return json<Schemas['User']>(db.session);
  }),

  http.post(api('/auth/logout'), ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    db.session = null;
    return empty(204);
  }),

  http.post(api('/auth/forgot-password'), ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    return empty(202); // always the same answer (REQ-5)
  }),

  http.post(api('/auth/reset-password'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['ResetPasswordRequest'];
    if (body.token !== 'valid') return error(409, 'TOKEN_INVALID_OR_EXPIRED');
    if ((body.password ?? '').length < 8) {
      return error(422, 'VALIDATION_ERROR', { fields: { password: 'TOO_SHORT' } });
    }
    return empty(204);
  }),

  http.get(api('/auth/me'), () => {
    if (!db.session) return unauthenticated();
    return json<Schemas['User']>(db.session);
  }),

  http.patch(api('/auth/me'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    const body = (await request.json()) as Schemas['UpdateMeRequest'];
    if (body.language !== 'en' && body.language !== 'tr') {
      return error(422, 'VALIDATION_ERROR', { fields: { language: 'NOT_IN_LIST' } });
    }
    db.session = { ...db.session, language: body.language };
    return json<Schemas['User']>(db.session);
  }),

  // --- Shared lists -----------------------------------------------------------------------
  http.get(api('/skills'), () => {
    if (!db.session) return unauthenticated();
    return json<Schemas['Skill'][]>([...db.skills].sort((a, b) => a.name.localeCompare(b.name)));
  }),

  http.post(api('/skills'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['NameRequest'];
    const name = (body.name ?? '').trim();
    if (!name || name.length > 80) {
      return error(422, 'VALIDATION_ERROR', { fields: { name: name ? 'TOO_LONG' : 'REQUIRED' } });
    }
    const existing = db.skills.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (existing) return json<Schemas['Skill']>(existing, 200);
    const created: Schemas['Skill'] = { id: nextId(), name };
    db.skills.push(created);
    return json<Schemas['Skill']>(created, 201);
  }),

  http.get(api('/team-roles'), () => {
    if (!db.session) return unauthenticated();
    return json<Schemas['TeamRole'][]>(
      [...db.teamRoles].sort((a, b) => a.name.localeCompare(b.name)),
    );
  }),

  http.post(api('/team-roles'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Schemas['NameRequest'];
    const name = (body.name ?? '').trim();
    if (!name || name.length > 80) {
      return error(422, 'VALIDATION_ERROR', { fields: { name: name ? 'TOO_LONG' : 'REQUIRED' } });
    }
    const existing = db.teamRoles.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (existing) return json<Schemas['TeamRole']>(existing, 200);
    const created: Schemas['TeamRole'] = { id: nextId(), name };
    db.teamRoles.push(created);
    return json<Schemas['TeamRole']>(created, 201);
  }),

  // --- Profile (REQ-8 – 13; Lina) -----------------------------------------------------------
  http.get(api('/profile'), () => {
    if (!db.session) return unauthenticated();
    if (db.session.role !== 'student') return error(403, 'FORBIDDEN');
    return json<Schemas['Profile']>(db.profile);
  }),

  http.put(api('/profile'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    if (db.session.role !== 'student') return error(403, 'FORBIDDEN');
    const body = (await request.json()) as Partial<Schemas['ProfileInput']>;
    const problems = profileProblems(body);
    // Invalid or incomplete: 422 naming each problem, nothing saved.
    if (Object.keys(problems).length > 0)
      return error(422, 'VALIDATION_ERROR', { fields: problems });
    const input = body as Schemas['ProfileInput'];
    const next: Schemas['Profile'] = {
      skills: input.skills.map((s) => ({
        skillId: s.skillId,
        name: db.skills.find((k) => k.id === s.skillId)!.name,
        level: s.level,
      })),
      roles: input.roleIds.map((id) => db.teamRoles.find((r) => r.id === id)!),
      hasExperience: input.hasExperience,
      workingPreferences: input.workingPreferences?.trim() || null,
      slots: [...input.slots].sort((a, b) => a - b),
      isComplete: true,
      versionNo: db.profile.versionNo,
      savedAt: db.profile.savedAt,
    };
    // A new version only when something changed (contract: PUT /profile 200).
    const comparable = (p: Schemas['Profile']) =>
      JSON.stringify([p.skills, p.roles, p.hasExperience, p.workingPreferences ?? null, p.slots]);
    if (comparable(next) !== comparable(db.profile)) {
      next.versionNo = (db.profile.versionNo ?? 0) + 1;
      next.savedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    db.profile = next;
    // Before the lock a project uses the live profile (StudentProjectListItem.profileComplete).
    for (const project of db.projects) if (project.state === 'open') project.profileComplete = true;
    return json<Schemas['Profile']>(db.profile);
  }),

  http.get(api('/profile/project-snapshots'), () => {
    if (!db.session) return unauthenticated();
    if (db.session.role !== 'student') return error(403, 'FORBIDDEN');
    return json<Schemas['ProjectSnapshotInfo'][]>(
      db.projects.map((p) => {
        const locked = p.state !== 'open';
        return {
          projectId: p.id,
          projectTitle: p.title,
          lockAt: p.lockAt,
          locked,
          snapshotSavedAt: locked ? p.snapshotSavedAt : null,
        };
      }),
    );
  }),

  // --- Projects (list only; the project screens add the rest) --------------------------------
  http.get(api('/projects'), () => {
    if (!db.session) return unauthenticated();
    // The contract has two list shapes: students and instructors see different fields.
    if (db.session.role === 'student') {
      return json<Schemas['StudentProjectListItem'][]>(
        db.projects.map((p) => ({
          id: p.id,
          title: p.title,
          courseName: p.courseName,
          lockAt: p.lockAt,
          state: p.state,
          findTeammates: p.findTeammates,
          teamsPublished: p.teamsPublished,
          profileComplete: p.profileComplete,
        })),
      );
    }
    return json<Schemas['InstructorProjectListItem'][]>(
      db.projects.map((p) => ({
        id: p.id,
        title: p.title,
        courseName: p.courseName,
        lockAt: p.lockAt,
        state: p.state,
        studentCount: p.studentCount,
      })),
    );
  }),

  // --- Notifications ------------------------------------------------------------------------
  http.get(api('/notifications'), () => {
    if (!db.session) return unauthenticated();
    const items = visibleNotifications().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json<Schemas['NotificationList']>({
      unreadCount: items.filter((n) => n.readAt === null).length,
      items,
    });
  }),

  http.post(api('/notifications/read-all'), ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    const now = new Date().toISOString();
    const mine = new Set(visibleNotifications().map((n) => n.id));
    db.notifications = db.notifications.map((n) =>
      mine.has(n.id) ? { ...n, readAt: n.readAt ?? now } : n,
    );
    return empty(204);
  }),

  http.post(api('/notifications/:notificationId/read'), ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return unauthenticated();
    const target = db.notifications.find((n) => n.id === params.notificationId);
    if (!target) return error(404, 'NOT_FOUND');
    target.readAt ??= new Date().toISOString();
    return empty(204);
  }),

  // --- Project screens (create, read, class list): src/mocks/projects.ts ----------------------
  ...projectHandlers,

  // --- Find Teammates (REQ-14 – 26; Lina): src/mocks/teammates.ts ----------------------------
  ...teammateHandlers,

  // --- View Assigned Team (REQ-27 – 29; Lina): src/mocks/myTeam.ts ----------------------------
  ...myTeamHandlers,

  // --- Generate Teams (polling): src/mocks/generation.ts ----------------------------------------
  ...generationHandlers,

  // --- Teams, draft or published: src/mocks/teams.ts --------------------------------------------
  ...teamHandlers,

  // --- Approve & Publish Teams: src/mocks/publication.ts ------------------------------------------
  ...publicationHandlers,

  // --- Modify Teams (preview and save one change): src/mocks/teamChanges.ts ---------------------
  ...teamChangeHandlers,

  // --- Compare Alternative Configurations: src/mocks/alternatives.ts -------------------------------
  ...alternativeHandlers,
];
