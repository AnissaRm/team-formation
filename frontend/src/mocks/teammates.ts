import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import {
  db,
  MOCK_STUDENT,
  nextId,
  type MockClassmate,
  type MockProject,
  type MockTeammateRequest,
} from './db';

type Schemas = components['schemas'];

// Mock answers for Find Teammates (REQ-14 – 26; SRS 3.2 "Find Teammates"), following
// docs/api/openapi.yaml. The real rules are Sara's (#58, backend/app/modules/requests).
//
// Seed (src/mocks/db.ts): every classmate is on both seeded projects. Open project: Ayla sent
// the student a pending request; the student's requests to Elif (declined) and Zeynep
// (cancelled) block a resend; Kerem's was withdrawn; Mert is at the maximum of 2 links;
// Deniz has no complete profile. Locked project: one accepted, one expired.
// Find Teammates "off": set a project's findTeammates to 'off' (or create one with requests off).
// The lock date passing (SRS 2b, 5a, 9b): lockProject(id), as the server does on its first call.

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown> | unknown[]>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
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

const LINK_STATUSES: Schemas['RequestStatus'][] = ['pending', 'accepted']; // count as a link (REQ-19)
const BLOCKS_RESEND: Schemas['RequestStatus'][] = ['declined', 'cancelled', 'expired']; // REQ-22

/** What the server does once the lock date has passed: read-only, pending requests expire. */
export function lockProject(projectId: string): void {
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) return;
  project.state = 'locked';
  project.findTeammates = 'read_only';
  const now = new Date().toISOString();
  // The instructor view of the same project shows the lock too.
  const detail = db.projectDetails[projectId];
  if (detail) Object.assign(detail, { state: 'locked', lockedAt: now });
  for (const r of db.teammateRequests) {
    if (r.projectId === projectId && r.status === 'pending')
      Object.assign(r, { status: 'expired', answeredAt: now });
  }
}

/** The signed-in student, or the error response (401 / 403 for an instructor, SEC-2). */
function student(): { id: string } | Response {
  if (!db.session) return error(401, 'NOT_AUTHENTICATED');
  if (db.session.role !== 'student') return error(403, 'FORBIDDEN');
  return { id: db.session.id };
}

const inProject = (projectId: string) =>
  db.teammateRequests.filter((r) => r.projectId === projectId);
const involves = (r: MockTeammateRequest, id: string) => r.senderId === id || r.receiverId === id;

/** Pending or accepted, sent or received. Only ever returned for the caller (REQ-20, SEC-3). */
function linksUsed(projectId: string, studentId: string): number {
  return inProject(projectId).filter(
    (r) => involves(r, studentId) && LINK_STATUSES.includes(r.status),
  ).length;
}

const maxLinks = (project: MockProject) => db.projectDetails[project.id]?.maxLinks ?? null;

/** The address of a seeded demo account (db.accounts), if the student has one. */
const emailOf = (studentId: string) =>
  Object.values(db.accounts).find((u) => u.id === studentId)?.email;

/** On the project's class list by address (a project created in the app, E2E-4). */
const onClassList = (projectId: string, studentId: string) => {
  const email = emailOf(studentId);
  return !!email && (db.classLists[projectId] ?? []).some((e) => e.email === email);
};

/** MOCK_STUDENT (demo.student1) as others see them: the live profile in db.profile. */
function mockStudent(): MockClassmate {
  return {
    studentId: MOCK_STUDENT.id,
    fullName: MOCK_STUDENT.fullName,
    skills: db.profile.skills,
    roles: db.profile.roles,
    slots: db.profile.slots,
    complete: db.profile.isComplete,
    projectIds: [],
  };
}

const personById = (id: string): MockClassmate | undefined =>
  id === MOCK_STUDENT.id ? mockStudent() : db.classmates.find((c) => c.studentId === id);

/**
 * In-app notification for a request (REQ-18, REQ-24, REQ-25), seen only by that student's address.
 * Only students with a seeded account get one: the other seeded classmates never sign in.
 */
function notify(
  recipientId: string,
  type: Schemas['Notification']['type'],
  projectId: string,
  otherId: string,
) {
  const email = emailOf(recipientId);
  if (!email) return;
  const id = nextId();
  db.notifications.push({
    id,
    type,
    projectId,
    payload: {
      projectTitle: db.projects.find((p) => p.id === projectId)?.title ?? '',
      otherStudentName: personById(otherId)?.fullName ?? '',
    },
    createdAt: new Date().toISOString(),
    readAt: null,
  });
  db.notificationRecipients[id] = email;
}

/** The StudentCard fields only (SEC-3): never experience, email or link count. */
function card(other: MockClassmate, viewerId: string): Schemas['StudentCard'] {
  const mine = new Set(personById(viewerId)?.slots ?? []);
  const sharedSlots = other.slots.filter((s) => mine.has(s));
  return {
    studentId: other.studentId,
    fullName: other.fullName,
    skills: other.skills,
    roles: other.roles,
    sharedHours: sharedSlots.length,
    sharedSlots,
  };
}

function requestOut(r: MockTeammateRequest, viewerId: string): Schemas['TeammateRequest'] {
  const direction = r.senderId === viewerId ? 'sent' : 'received';
  const otherId = direction === 'sent' ? r.receiverId : r.senderId;
  const other = personById(otherId)!;
  return {
    id: r.id,
    projectId: r.projectId,
    status: r.status,
    direction,
    other: card(other, viewerId),
    createdAt: r.createdAt,
    answeredAt: r.answeredAt,
  };
}

/** REQ-14, flows 2a / 2b / 5a: on, and before the lock date. Then the own profile (2c, REQ-15). */
function closedOrIncomplete(project: MockProject, meId: string): Response | null {
  if (project.findTeammates === 'off') return error(409, 'REQUESTS_OFF');
  if (project.findTeammates === 'read_only') return error(409, 'REQUESTS_CLOSED');
  if (!personById(meId)?.complete) return error(409, 'PROFILE_INCOMPLETE');
  return null;
}

/** The other students of the project: seeded classmates, and demo accounts on its class list. */
const classmatesOf = (projectId: string, meId: string) =>
  [...db.classmates, mockStudent()].filter(
    (c) =>
      c.studentId !== meId &&
      (c.projectIds.includes(projectId) || onClassList(projectId, c.studentId)),
  );

/** The pending or accepted request between the two, either direction (REQ-23). */
const openBetween = (projectId: string, a: string, b: string) =>
  inProject(projectId).find(
    (r) => involves(r, a) && involves(r, b) && LINK_STATUSES.includes(r.status),
  );

const resendBlocked = (projectId: string, senderId: string, receiverId: string) =>
  inProject(projectId).some(
    (r) =>
      r.senderId === senderId && r.receiverId === receiverId && BLOCKS_RESEND.includes(r.status),
  );

/** accept / decline / cancel: who may do it and the new status (REQ-24, REQ-25). */
const ANSWERS = {
  accept: { side: 'receiverId', status: 'accepted' },
  decline: { side: 'receiverId', status: 'declined' },
  cancel: { side: 'senderId', status: 'cancelled' },
} as const;

function answerHandler(action: keyof typeof ANSWERS): HttpHandler {
  return http.post(api(`/teammate-requests/:requestId/${action}`), ({ request, params }) => {
    if (request.headers.get('X-Requested-With') !== 'fetch') return error(403, 'FORBIDDEN');
    const me = student();
    if (me instanceof Response) return me;
    const r = db.teammateRequests.find((x) => x.id === params.requestId);
    if (!r || !involves(r, me.id)) return error(404, 'NOT_FOUND');
    if (r[ANSWERS[action].side] !== me.id) return error(403, 'FORBIDDEN'); // e.g. accepting one's own request
    // Contract: no longer pending (answered, cancelled, or expired at the lock date, 9b / 9c / 7b).
    if (r.status !== 'pending')
      return error(409, 'REQUEST_NOT_PENDING', { details: { status: r.status } });
    // Contract (#74): still pending, but requests were turned off meanwhile (REQ-14).
    // REQUESTS_CLOSED is the safety net after the lock date (the lock expires pending requests first).
    const project = db.projects.find((p) => p.id === r.projectId);
    if (project?.findTeammates === 'off') return error(409, 'REQUESTS_OFF');
    if (project?.findTeammates === 'read_only') return error(409, 'REQUESTS_CLOSED');
    Object.assign(r, { status: ANSWERS[action].status, answeredAt: new Date().toISOString() });
    // The other side is told (REQ-24, REQ-25): the sender of an answer, the receiver of a cancel.
    const NOTIFIED = {
      accept: 'request_accepted',
      decline: 'request_declined',
      cancel: 'request_cancelled',
    } as const;
    const otherId = r.senderId === me.id ? r.receiverId : r.senderId;
    notify(otherId, NOTIFIED[action], r.projectId, me.id);
    return json<Schemas['TeammateRequest']>(requestOut(r, me.id));
  });
}

export const teammateHandlers: HttpHandler[] = [
  http.get(api('/projects/:projectId/teammates/recommendations'), ({ params }) => {
    const me = student();
    if (me instanceof Response) return me;
    const project = db.projects.find((p) => p.id === params.projectId);
    if (!project) return error(404, 'NOT_FOUND');
    const refused = closedOrIncomplete(project, me.id);
    if (refused) return refused;
    const used = linksUsed(project.id, me.id);
    const max = maxLinks(project) ?? 0;
    // Ranked best first (REQ-16); the mock ranks by shared hours. The score is never returned.
    const ranked = classmatesOf(project.id, me.id)
      .filter((c) => c.complete)
      .map((c) => card(c, me.id))
      .sort((a, b) => b.sharedHours - a.sharedHours || a.fullName.localeCompare(b.fullName));
    const recommendations = ranked.map((c): Schemas['Recommendation'] => {
      const open = openBetween(project.id, me.id, c.studentId);
      const latest = [...inProject(project.id)]
        .reverse()
        .find((r) => involves(r, me.id) && involves(r, c.studentId));
      const reason = open
        ? 'REQUEST_ALREADY_EXISTS'
        : resendBlocked(project.id, me.id, c.studentId)
          ? 'REQUEST_RESEND_NOT_ALLOWED'
          : used >= max
            ? 'LINK_LIMIT_SELF'
            : null; // never the classmate's own count (REQ-20): RECEIVER_FULL shows only on sending
      return {
        ...c,
        requestStatus: (open ?? latest)?.status ?? null,
        canSendRequest: reason === null,
        sendBlockedReason: reason,
      };
    });
    return json<Schemas['Recommendations']>({ linksUsed: used, maxLinks: max, recommendations });
  }),

  // Readable in every state (REQ-14, REQ-17); after the lock the pending ones show as expired.
  http.get(api('/projects/:projectId/teammate-requests'), ({ params }) => {
    const me = student();
    if (me instanceof Response) return me;
    const project = db.projects.find((p) => p.id === params.projectId);
    if (!project) return error(404, 'NOT_FOUND');
    const mine = inProject(project.id)
      .filter((r) => involves(r, me.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => requestOut(r, me.id));
    return json<Schemas['MyRequests']>({
      state: project.findTeammates,
      linksUsed: linksUsed(project.id, me.id),
      maxLinks: project.findTeammates === 'off' ? null : maxLinks(project),
      sent: mine.filter((r) => r.direction === 'sent'),
      received: mine.filter((r) => r.direction === 'received'),
    });
  }),

  // Checked in the contract's order (REQ-18 – 23).
  http.post(api('/projects/:projectId/teammate-requests'), async ({ request, params }) => {
    if (request.headers.get('X-Requested-With') !== 'fetch') return error(403, 'FORBIDDEN');
    const me = student();
    if (me instanceof Response) return me;
    const project = db.projects.find((p) => p.id === params.projectId);
    if (!project) return error(404, 'NOT_FOUND');
    const refused = closedOrIncomplete(project, me.id);
    if (refused) return refused;
    const { receiverId } = (await request.json()) as Partial<Schemas['SendRequest']>;
    // The contract does not name the 422 field problem; #58 answers NOT_IN_LIST.
    const other = classmatesOf(project.id, me.id).find((c) => c.studentId === receiverId);
    if (!other) return error(422, 'VALIDATION_ERROR', { fields: { receiverId: 'NOT_IN_LIST' } });
    if (!other.complete) return error(409, 'RECEIVER_PROFILE_INCOMPLETE'); // 5d
    const existing = openBetween(project.id, me.id, other.studentId);
    if (existing) return json<Schemas['TeammateRequest']>(requestOut(existing, me.id), 200); // 5f
    if (resendBlocked(project.id, me.id, other.studentId))
      return error(409, 'REQUEST_RESEND_NOT_ALLOWED'); // 5e
    const max = maxLinks(project) ?? 0;
    if (linksUsed(project.id, me.id) >= max) {
      const pendingReceived = inProject(project.id).filter(
        (r) => r.receiverId === me.id && r.status === 'pending',
      ).length;
      return error(409, 'LINK_LIMIT_SELF', { details: { pendingReceived, max } }); // 5b
    }
    if (linksUsed(project.id, other.studentId) >= max) return error(409, 'RECEIVER_FULL'); // 5c: no count
    const created: MockTeammateRequest = {
      id: crypto.randomUUID(),
      projectId: project.id,
      senderId: me.id,
      receiverId: other.studentId,
      status: 'pending',
      createdAt: new Date().toISOString(),
      answeredAt: null,
    };
    db.teammateRequests.push(created);
    notify(other.studentId, 'request_received', project.id, me.id); // REQ-18
    return json<Schemas['TeammateRequest']>(requestOut(created, me.id), 201);
  }),

  http.get(api('/teammate-requests/:requestId'), ({ params }) => {
    const me = student();
    if (me instanceof Response) return me;
    const r = db.teammateRequests.find((x) => x.id === params.requestId);
    if (!r || !involves(r, me.id)) return error(404, 'NOT_FOUND'); // existence not revealed
    return json<Schemas['TeammateRequest']>(requestOut(r, me.id));
  }),

  answerHandler('accept'),
  answerHandler('decline'),
  answerHandler('cancel'),
];
