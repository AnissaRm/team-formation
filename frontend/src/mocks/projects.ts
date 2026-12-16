import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, MOCK_STUDENT, nextId, type MockProject } from './db';
import { asTeamMember, refreshConfiguration } from './teams';

type Schemas = components['schemas'];

// Mock answers for the project endpoints of the instructor screens (Create Project, REQ-30 – 37).
// Behaviour follows docs/api/openapi.yaml and SRS 3.2 "Create Project"; the real rules are Sara's
// (projects module). Nested field keys follow the back end's 422 shape: "skillRequirements.0.membersNeeded".
//
// Test values:
//   class list: any address that is not name@std.medipol.edu.tr is listed as invalid (REQ-31).
//   CSV upload: a file in which no cell contains "@" answers CSV_UNREADABLE.

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown> | unknown[]>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(
  status: number,
  code: Schemas['ErrorCode'],
  fields?: Record<string, Schemas['FieldProblem']>,
): Response {
  return json<Schemas['Error']>({ error: { code, ...(fields && { fields }) } }, status);
}

const missingCsrfHeader = (request: Request) => request.headers.get('X-Requested-With') !== 'fetch';

const STUDENT_EMAIL = /^[^@\s]+@std\.medipol\.edu\.tr$/;

/** REQ-31: only student addresses, each once; invalid ones are listed and not added. */
export function addToClassList(projectId: string, emails: string[]): Schemas['AddStudentsResult'] {
  const list = (db.classLists[projectId] ??= []);
  const result: Schemas['AddStudentsResult'] = { added: 0, duplicates: 0, invalid: [] };
  for (const raw of emails) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (!STUDENT_EMAIL.test(email)) {
      result.invalid.push(raw.trim());
      continue;
    }
    if (list.some((entry) => entry.email === email)) {
      result.duplicates += 1;
      continue;
    }
    const entry: Schemas['ClassListEntry'] = {
      id: nextId(),
      email,
      fullName: null,
      registered: false,
      profileStatus: 'none',
      addedAt: new Date().toISOString(),
    };
    list.push(entry);
    // REQ-39: the added student is notified in-app (seen only by that address in the mock).
    const notificationId = nextId();
    db.notifications.push({
      id: notificationId,
      type: 'added_to_project',
      projectId,
      payload: { projectTitle: db.projectDetails[projectId]?.title ?? '' },
      createdAt: new Date().toISOString(),
      readAt: null,
    });
    db.notificationRecipients[notificationId] = email;
    // Added after generation: in no team until placed (state machine, REQ-63).
    const config = db.configurations[projectId];
    if (config) {
      config.unplacedEntries.push(asTeamMember(entry));
      config.revision += 1; // D34
    }
    result.added += 1;
  }
  const detail = db.projectDetails[projectId];
  if (detail) detail.counts = { ...detail.counts, students: list.length };
  const item = db.projects.find((p) => p.id === projectId);
  if (item) item.studentCount = list.length;
  return result;
}

/** REQ-36 and the contract's field rules, as the back end answers them (422 fields). */
function validateCreate(body: Partial<Schemas['ProjectCreate']>) {
  const fields: Record<string, Schemas['FieldProblem']> = {};
  if (!body.title?.trim()) fields.title = 'REQUIRED';
  if (!body.courseName?.trim()) fields.courseName = 'REQUIRED';
  const min = body.minTeamSize;
  const max = body.maxTeamSize;
  if (min === undefined || min === null) fields.minTeamSize = 'REQUIRED';
  else if (!Number.isInteger(min) || min < 1) fields.minTeamSize = 'OUT_OF_RANGE';
  if (max === undefined || max === null) fields.maxTeamSize = 'REQUIRED';
  else if (!Number.isInteger(max) || max < 1) fields.maxTeamSize = 'OUT_OF_RANGE';
  if (typeof min === 'number' && typeof max === 'number' && min > max) {
    fields.minTeamSize = 'OUT_OF_RANGE';
    fields.maxTeamSize = 'OUT_OF_RANGE';
  }
  const seenSkills = new Set<string>();
  (body.skillRequirements ?? []).forEach((req, i) => {
    if (!db.skills.some((s) => s.id === req.skillId))
      fields[`skillRequirements.${i}.skillId`] = 'NOT_IN_LIST';
    else if (seenSkills.has(req.skillId)) fields[`skillRequirements.${i}.skillId`] = 'DUPLICATE';
    seenSkills.add(req.skillId);
    if (!Number.isInteger(req.membersNeeded) || req.membersNeeded < 1)
      fields[`skillRequirements.${i}.membersNeeded`] = 'OUT_OF_RANGE';
    else if (typeof max === 'number' && req.membersNeeded > max)
      fields[`skillRequirements.${i}.membersNeeded`] = 'OUT_OF_RANGE';
  });
  const seenRoles = new Set<string>();
  (body.roleRequirements ?? []).forEach((req, i) => {
    if (!db.teamRoles.some((r) => r.id === req.roleId))
      fields[`roleRequirements.${i}.roleId`] = 'NOT_IN_LIST';
    else if (seenRoles.has(req.roleId)) fields[`roleRequirements.${i}.roleId`] = 'DUPLICATE';
    seenRoles.add(req.roleId);
    if (!Number.isInteger(req.membersNeeded) || req.membersNeeded < 1)
      fields[`roleRequirements.${i}.membersNeeded`] = 'OUT_OF_RANGE';
  });
  if ((body.minSharedHours ?? 0) < 0) fields.minSharedHours = 'OUT_OF_RANGE';
  if (body.requestsEnabled && (body.maxLinks === undefined || body.maxLinks === null))
    fields.maxLinks = 'REQUIRED';
  else if (typeof body.maxLinks === 'number' && body.maxLinks < 1) fields.maxLinks = 'OUT_OF_RANGE';
  if (!body.lockAt) fields.lockAt = 'REQUIRED';
  else if (Number.isNaN(Date.parse(body.lockAt))) fields.lockAt = 'OUT_OF_RANGE';
  else if (Date.parse(body.lockAt) <= Date.now()) fields.lockAt = 'IN_PAST';
  return fields;
}

/** Reads a CSV the way the contract says: first column, or a column named "email". */
function emailsFromCsv(text: string): string[] {
  const rows = text
    .split(/\r?\n/)
    .map((row) => row.split(/[,;]/).map((cell) => cell.trim().replace(/^"|"$/g, '')))
    .filter((cells) => cells.some(Boolean));
  if (rows.length === 0) return [];
  const header = rows[0].map((cell) => cell.toLowerCase());
  const column = Math.max(header.indexOf('email'), 0);
  const body = header.includes('email') ? rows.slice(1) : rows;
  return body.map((cells) => cells[column] ?? '').filter(Boolean);
}

/** The saved settings in the shape of a create body, so validateCreate can check an edit too. */
function asCreate(detail: Schemas['ProjectInstructorView']): Schemas['ProjectCreate'] {
  return {
    title: detail.title,
    courseName: detail.courseName,
    description: detail.description,
    minTeamSize: detail.minTeamSize,
    maxTeamSize: detail.maxTeamSize,
    skillRequirements: detail.skillRequirements.map(({ skillId, minLevel, membersNeeded }) => ({
      skillId,
      minLevel,
      membersNeeded,
    })),
    roleRequirements: detail.roleRequirements.map(({ roleId, membersNeeded }) => ({
      roleId,
      membersNeeded,
    })),
    experienceRequired: detail.experienceRequired,
    minSharedHours: detail.minSharedHours,
    requestsEnabled: detail.requestsEnabled,
    maxLinks: detail.maxLinks,
    lockAt: detail.lockAt,
  };
}

const lockPassed = (detail: Schemas['ProjectInstructorView']) =>
  detail.lockedAt !== null || Date.parse(detail.lockAt) <= Date.now();

function ownProject(projectId: string) {
  return db.session?.role === 'instructor' ? db.projectDetails[projectId] : undefined;
}

export const projectHandlers: HttpHandler[] = [
  http.post(api('/projects'), async ({ request }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const key = request.headers.get('Idempotency-Key');
    if (!key) return error(422, 'VALIDATION_ERROR', { 'Idempotency-Key': 'REQUIRED' });
    // Flow 13a: "Create" sent twice with the same key answers the first project again.
    const firstId = db.createdByKey[key];
    if (firstId) return json<Schemas['ProjectInstructorView']>(db.projectDetails[firstId], 201);

    const body = (await request.json()) as Partial<Schemas['ProjectCreate']>;
    const fields = validateCreate(body);
    if (Object.keys(fields).length > 0) return error(422, 'VALIDATION_ERROR', fields);
    const valid = body as Schemas['ProjectCreate'];

    const id = nextId();
    const skillName = (skillId: string) => db.skills.find((s) => s.id === skillId)?.name ?? '';
    const roleName = (roleId: string) => db.teamRoles.find((r) => r.id === roleId)?.name ?? '';
    const requestsEnabled = valid.requestsEnabled ?? false;
    const detail: Schemas['ProjectInstructorView'] = {
      id,
      title: valid.title.trim(),
      courseName: valid.courseName.trim(),
      description: valid.description ?? '',
      minTeamSize: valid.minTeamSize,
      maxTeamSize: valid.maxTeamSize,
      skillRequirements: (valid.skillRequirements ?? []).map((r) => ({
        ...r,
        name: skillName(r.skillId),
      })),
      roleRequirements: (valid.roleRequirements ?? []).map((r) => ({
        ...r,
        name: roleName(r.roleId),
      })),
      experienceRequired: valid.experienceRequired ?? false,
      minSharedHours: valid.minSharedHours ?? 0,
      requestsEnabled,
      maxLinks: requestsEnabled ? (valid.maxLinks ?? null) : null,
      lockAt: new Date(valid.lockAt).toISOString().replace('.000Z', 'Z'),
      lockedAt: null,
      publishedAt: null,
      state: 'open',
      importance: {
        requiredSkills: 'normal',
        experience: 'normal',
        preferredRoles: 'normal',
        sharedHours: 'normal',
      },
      counts: { students: 0, registered: 0, completeProfiles: 0 },
      createdAt: new Date().toISOString(),
    };
    const item: MockProject = {
      id,
      title: detail.title,
      courseName: detail.courseName,
      lockAt: detail.lockAt,
      state: 'open',
      studentCount: 0,
      findTeammates: requestsEnabled ? 'open' : 'off',
      teamsPublished: false,
      profileComplete: false,
      snapshotSavedAt: null, // a new project is open: no snapshot yet
    };
    db.projectDetails[id] = detail;
    db.classLists[id] = [];
    db.projects.unshift(item);
    if (valid.emails?.length) addToClassList(id, valid.emails);
    db.createdByKey[key] = id;
    return json<Schemas['ProjectInstructorView']>(db.projectDetails[id], 201);
  }),

  http.get(api('/projects/:projectId'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    const id = String(params.projectId);
    if (db.session.role === 'instructor') {
      const detail = db.projectDetails[id];
      return detail ? json<Schemas['ProjectInstructorView']>(detail) : error(404, 'NOT_FOUND');
    }
    const item = db.projects.find((p) => p.id === id);
    const detail = db.projectDetails[id];
    if (!item || !detail) return error(404, 'NOT_FOUND');
    return json<Schemas['ProjectStudentView']>({
      id,
      title: item.title,
      courseName: item.courseName,
      description: detail.description,
      lockAt: item.lockAt,
      state: item.state,
      findTeammates: item.findTeammates,
      teamsPublished: item.teamsPublished,
      skillRequirements: detail.skillRequirements,
      roleRequirements: detail.roleRequirements,
    });
  }),

  http.get(api('/projects/:projectId/class-list'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    if (!ownProject(id)) return error(404, 'NOT_FOUND');
    return json<Schemas['ClassListEntry'][]>(db.classLists[id] ?? []);
  }),

  // SEC-3: one student's full profile, for the instructor only. After the lock date the snapshot,
  // before it the live profile, "none" while the address has no account or no saved profile.
  http.get(api('/projects/:projectId/class-list/:entryId/profile'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    const entry = (db.classLists[id] ?? []).find((e) => e.id === params.entryId);
    if (!entry) return error(404, 'NOT_FOUND');
    return json<Schemas['StudentFullProfile']>(fullProfile(id, entry));
  }),

  http.post(api('/projects/:projectId/class-list'), async ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
    const body = (await request.json()) as Partial<Schemas['AddStudentsRequest']>;
    if (!Array.isArray(body.emails) || body.emails.length === 0) {
      return error(422, 'VALIDATION_ERROR', { emails: 'REQUIRED' });
    }
    return json<Schemas['AddStudentsResult']>(addToClassList(id, body.emails));
  }),

  http.post(api('/projects/:projectId/class-list/csv'), async ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
    let file: FormDataEntryValue | null = null;
    try {
      file = (await request.formData()).get('file');
    } catch {
      return error(422, 'CSV_UNREADABLE');
    }
    if (!file || typeof file === 'string')
      return error(422, 'VALIDATION_ERROR', { file: 'REQUIRED' });
    const emails = emailsFromCsv(await file.text());
    if (!emails.some((cell) => cell.includes('@'))) return error(422, 'CSV_UNREADABLE');
    return json<Schemas['AddStudentsResult']>(addToClassList(id, emails));
  }),

  // Edit Project (REQ-36, REQ-38 – 40): only the fields sent change.
  http.patch(api('/projects/:projectId'), async ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
    const body = (await request.json()) as Schemas['ProjectUpdate'];
    if (body.lockAt !== undefined && lockPassed(project)) return error(409, 'LOCK_DATE_PASSED');

    const merged = { ...asCreate(project), ...body };
    if (body.requestsEnabled === false) merged.maxLinks = null;
    const fields = validateCreate(merged);
    if (body.lockAt === undefined) delete fields.lockAt; // an unchanged date is not checked again
    if (Object.keys(fields).length > 0) return error(422, 'VALIDATION_ERROR', fields);

    const skillName = (skillId: string) => db.skills.find((s) => s.id === skillId)?.name ?? '';
    const roleName = (roleId: string) => db.teamRoles.find((r) => r.id === roleId)?.name ?? '';
    const next: Schemas['ProjectInstructorView'] = {
      ...project,
      title: merged.title.trim(),
      courseName: merged.courseName.trim(),
      description: merged.description ?? '',
      minTeamSize: merged.minTeamSize,
      maxTeamSize: merged.maxTeamSize,
      skillRequirements: (merged.skillRequirements ?? []).map((r) => ({
        ...r,
        name: skillName(r.skillId),
      })),
      roleRequirements: (merged.roleRequirements ?? []).map((r) => ({
        ...r,
        name: roleName(r.roleId),
      })),
      experienceRequired: merged.experienceRequired ?? false,
      minSharedHours: merged.minSharedHours ?? 0,
      requestsEnabled: merged.requestsEnabled ?? false,
      maxLinks: merged.requestsEnabled ? (merged.maxLinks ?? null) : null,
      lockAt: new Date(merged.lockAt).toISOString().replace('.000Z', 'Z'),
    };
    db.projectDetails[id] = next;
    const item = db.projects.find((p) => p.id === id);
    if (item) {
      item.title = next.title;
      item.courseName = next.courseName;
      item.lockAt = next.lockAt;
      if (!next.requestsEnabled) item.findTeammates = 'off';
      else if (item.findTeammates === 'off') item.findTeammates = 'open';
    }
    return json<Schemas['ProjectInstructorView']>(next);
  }),

  // REQ-38, REQ-40: remove one student until the teams are published.
  http.delete(api('/projects/:projectId/class-list/:entryId'), ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
    const list = db.classLists[id] ?? [];
    const index = list.findIndex((entry) => entry.id === params.entryId);
    if (index === -1) return error(404, 'NOT_FOUND');
    const [removed] = list.splice(index, 1);
    const config = db.configurations[id];
    if (config) {
      config.unplacedEntries = config.unplacedEntries.filter((m) => m.entryId !== removed.id);
      config.teams = config.teams.map((team) => ({
        ...team,
        members: team.members.filter((m) => m.entryId !== removed.id),
      }));
      refreshConfiguration(id);
    }
    project.counts = { ...project.counts, students: list.length };
    const item = db.projects.find((p) => p.id === id);
    if (item) item.studentCount = project.counts.students;
    return new HttpResponse(null, { status: 204 });
  }),
];

/** The profile behind a class-list entry, as the server's student_full_profile builds it. */
function fullProfile(
  projectId: string,
  entry: Schemas['ClassListEntry'],
): Schemas['StudentFullProfile'] {
  const account = db.accounts[entry.email];
  const base = { entryId: entry.id, fullName: entry.fullName ?? account?.fullName ?? null };
  const none: Schemas['StudentFullProfile'] = {
    ...base,
    email: entry.email,
    source: 'none',
    savedAt: null,
    skills: [],
    roles: [],
    hasExperience: null,
    workingPreferences: null,
    slots: [],
    isComplete: false,
  };
  if (!account) return none;
  const own = account.id === MOCK_STUDENT.id ? db.profile : null;
  const classmate = db.classmates.find((c) => c.studentId === account.id);
  if (!own && !classmate) return none;
  if (own && own.savedAt === null) return none;
  const project = db.projects.find((p) => p.id === projectId);
  const locked = db.projectDetails[projectId]?.state !== 'open';
  return {
    ...none,
    source: locked ? 'snapshot' : 'live',
    savedAt: (locked ? (project?.snapshotSavedAt ?? own?.savedAt) : own?.savedAt) ?? null,
    skills: own?.skills ?? classmate?.skills ?? [],
    roles: own?.roles ?? classmate?.roles ?? [],
    hasExperience: own ? (own.hasExperience ?? null) : true,
    workingPreferences: own?.workingPreferences ?? null,
    slots: own?.slots ?? classmate?.slots ?? [],
    isComplete: own?.isComplete ?? classmate?.complete ?? false,
  };
}
