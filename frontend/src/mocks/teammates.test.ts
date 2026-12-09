import { beforeEach, describe, expect, it } from 'vitest';
import { client, isApiError, unwrap, unwrapWithStatus, type ApiError } from '../api';
import { CLASSMATE, DEMO_STUDENT, db, resetMockDb } from './db';
import { lockProject } from './teammates';

// The Find Teammates mock follows docs/api/openapi.yaml; each test names its SRS 3.2 flow and REQ.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const AYLA_PENDING = '00000000-0000-4000-8000-000000000401'; // Ayla -> the student, pending

const project = (projectId: string) => ({ params: { path: { projectId } } });
const req = (requestId: string) => ({ params: { path: { requestId } } });
const recommendations = (projectId = OPEN) =>
  unwrap(client.GET('/projects/{projectId}/teammates/recommendations', project(projectId)));
const myRequests = (projectId = OPEN) =>
  unwrap(client.GET('/projects/{projectId}/teammate-requests', project(projectId)));
const send = (receiverId: string, projectId = OPEN) =>
  unwrapWithStatus(
    client.POST('/projects/{projectId}/teammate-requests', {
      ...project(projectId),
      body: { receiverId },
    }),
  );
const accept = (id: string) =>
  unwrap(client.POST('/teammate-requests/{requestId}/accept', req(id)));
const decline = (id: string) =>
  unwrap(client.POST('/teammate-requests/{requestId}/decline', req(id)));
const cancel = (id: string) =>
  unwrap(client.POST('/teammate-requests/{requestId}/cancel', req(id)));

/** The error a call ends with, as { status, code, details?, fields? } for one-line checks. */
async function failure(call: Promise<unknown>): Promise<Partial<ApiError>> {
  try {
    await call;
  } catch (e) {
    if (!isApiError(e)) throw e;
    const { status, code, details, fields } = e;
    return {
      status,
      code,
      ...(Object.keys(details).length && { details }),
      ...(Object.keys(fields).length && { fields }),
    };
  }
  throw new Error('expected an error');
}

const CARD_KEYS = 'studentId fullName skills roles sharedHours sharedSlots'.split(' ');
const RECOMMENDATION_KEYS = [...CARD_KEYS, 'requestStatus', 'canSendRequest', 'sendBlockedReason'];

/** The signed-in student has saved a complete profile (Monday 14:00 – 17:00 free). */
function completeProfile() {
  db.profile = { ...db.profile, isComplete: true, slots: [14, 15, 16], versionNo: 1 };
}

beforeEach(() => resetMockDb('student'));

describe('Find Teammates mock: availability (REQ-14 – 17)', () => {
  it('2a REQ-14: requests off -> REQUESTS_OFF; the Requests list still answers with state off', async () => {
    completeProfile();
    db.projects[0].findTeammates = 'off';
    expect(await failure(recommendations())).toMatchObject({ status: 409, code: 'REQUESTS_OFF' });
    expect(await failure(send(CLASSMATE.kerem))).toMatchObject({ code: 'REQUESTS_OFF' });
    expect(await myRequests()).toMatchObject({ state: 'off', maxLinks: null });
  });

  it('2b REQ-14: after the lock date -> REQUESTS_CLOSED; the list is read-only with accepted and expired', async () => {
    completeProfile();
    expect(await failure(recommendations(LOCKED))).toMatchObject({
      status: 409,
      code: 'REQUESTS_CLOSED',
    });
    const list = await myRequests(LOCKED);
    expect(list.state).toBe('read_only');
    expect([...list.sent, ...list.received].map((r) => r.status).sort()).toEqual([
      'accepted',
      'expired',
    ]);
  });

  it('2c REQ-15: own profile incomplete -> PROFILE_INCOMPLETE', async () => {
    expect(await failure(recommendations())).toMatchObject({
      status: 409,
      code: 'PROFILE_INCOMPLETE',
    });
    expect(await failure(send(CLASSMATE.kerem))).toMatchObject({ code: 'PROFILE_INCOMPLETE' });
  });

  it('3a REQ-16: no classmate with a complete profile -> an empty list', async () => {
    completeProfile();
    for (const c of db.classmates) c.complete = false;
    expect((await recommendations()).recommendations).toEqual([]);
  });

  it('REQ-16, REQ-17, SEC-3: ranked, only complete profiles, only card fields; links are my own', async () => {
    completeProfile();
    const result = await recommendations();
    expect(result).toMatchObject({ linksUsed: 1, maxLinks: 2 }); // Ayla's pending request
    const names = result.recommendations.map((r) => r.fullName);
    expect(names).not.toContain('Deniz Çelik');
    expect(names[0]).toBe('Ayla Demir'); // 3 shared hours, the most
    for (const r of result.recommendations) {
      expect(Object.keys(r).sort()).toEqual(RECOMMENDATION_KEYS.sort());
    }
    // Mert is at the maximum, but nothing before sending says so (REQ-20).
    expect(result.recommendations.find((r) => r.studentId === CLASSMATE.mert)).toMatchObject({
      canSendRequest: true,
      sendBlockedReason: null,
    });
  });
});

describe('Find Teammates mock: sending (REQ-18 – 23, REQ-26)', () => {
  beforeEach(completeProfile);

  it('5a REQ-26: sending once the lock date has passed -> REQUESTS_CLOSED', async () => {
    lockProject(OPEN);
    expect(await failure(send(CLASSMATE.kerem))).toMatchObject({
      status: 409,
      code: 'REQUESTS_CLOSED',
    });
  });

  it('5b REQ-19: at my maximum -> LINK_LIMIT_SELF with {pendingReceived, max}', async () => {
    await send(CLASSMATE.kerem); // 2 of 2
    const e = await failure(send(CLASSMATE.mert)); // checked before RECEIVER_FULL
    expect(e).toMatchObject({
      status: 409,
      code: 'LINK_LIMIT_SELF',
      details: { pendingReceived: 1, max: 2 },
    });
    const elif = (await recommendations()).recommendations.find(
      (r) => r.studentId === CLASSMATE.elif,
    );
    expect(elif?.sendBlockedReason).toBe('REQUEST_RESEND_NOT_ALLOWED'); // own rule wins over the limit
  });

  it('5c REQ-20: the other student is at the maximum -> RECEIVER_FULL with no count in the body', async () => {
    const response = await fetch(
      new URL(`/api/v1/projects/${OPEN}/teammate-requests`, window.location.origin),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ receiverId: CLASSMATE.mert }),
      },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: 'RECEIVER_FULL' } });
  });

  it('5d REQ-21: the other student has no complete profile -> RECEIVER_PROFILE_INCOMPLETE; not a classmate -> 422', async () => {
    expect(await failure(send(CLASSMATE.deniz))).toMatchObject({
      status: 409,
      code: 'RECEIVER_PROFILE_INCOMPLETE',
    });
    const e = await failure(send(db.session!.id)); // oneself
    expect(e).toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: { receiverId: 'NOT_IN_LIST' },
    });
  });

  it('5e REQ-22: no new request after a decline or a cancel in the same direction', async () => {
    expect(await failure(send(CLASSMATE.elif))).toMatchObject({
      code: 'REQUEST_RESEND_NOT_ALLOWED',
    });
    expect(await failure(send(CLASSMATE.zeynep))).toMatchObject({
      code: 'REQUEST_RESEND_NOT_ALLOWED',
    });
    expect((await send(CLASSMATE.kerem)).status).toBe(201); // withdrawn does not block
  });

  it('5f REQ-23: 201 for a new request, 200 with the same one when it already exists (either direction)', async () => {
    const first = await send(CLASSMATE.kerem);
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ status: 'pending', direction: 'sent', answeredAt: null });
    const again = await send(CLASSMATE.kerem);
    expect(again).toMatchObject({ status: 200, data: { id: first.data.id } });
    const back = await send(CLASSMATE.ayla); // Ayla already asked the student
    expect(back).toMatchObject({ status: 200, data: { id: AYLA_PENDING, direction: 'received' } });
    expect((await myRequests()).linksUsed).toBe(2);
  });
});

describe('Find Teammates mock: answering (REQ-24 – 26)', () => {
  beforeEach(completeProfile);

  it('7a REQ-25: the sender cancels a pending request; the slot is free again', async () => {
    const { data } = await send(CLASSMATE.kerem);
    expect(await cancel(data.id)).toMatchObject({ status: 'cancelled', direction: 'sent' });
    expect((await myRequests()).linksUsed).toBe(1);
  });

  it('7b REQ-25: cancelling a request that is no longer pending -> REQUEST_NOT_PENDING {status}', async () => {
    const { data } = await send(CLASSMATE.kerem);
    await cancel(data.id);
    expect(await failure(cancel(data.id))).toMatchObject({
      status: 409,
      code: 'REQUEST_NOT_PENDING',
      details: { status: 'cancelled' },
    });
  });

  it('9a REQ-24: the receiver declines; accepting at the maximum is allowed (step 9)', async () => {
    expect(await decline(AYLA_PENDING)).toMatchObject({
      status: 'declined',
      direction: 'received',
    });
    expect((await myRequests()).linksUsed).toBe(0);
    resetMockDb('student');
    completeProfile();
    await send(CLASSMATE.kerem); // 2 of 2
    expect(await accept(AYLA_PENDING)).toMatchObject({ status: 'accepted' });
  });

  it('9c REQ-24: answered twice -> REQUEST_NOT_PENDING with the current status; only the receiver answers', async () => {
    await accept(AYLA_PENDING);
    expect(await failure(decline(AYLA_PENDING))).toMatchObject({
      code: 'REQUEST_NOT_PENDING',
      details: { status: 'accepted' },
    });
    const { data } = await send(CLASSMATE.kerem);
    expect(await failure(accept(data.id))).toMatchObject({ status: 403, code: 'FORBIDDEN' }); // own request
  });

  it('9b REQ-26: answering after the lock date -> REQUEST_NOT_PENDING with status expired', async () => {
    lockProject(OPEN);
    expect(await failure(accept(AYLA_PENDING))).toMatchObject({
      status: 409,
      code: 'REQUEST_NOT_PENDING',
      details: { status: 'expired' },
    });
    expect((await myRequests()).state).toBe('read_only');
  });

  it('REQ-14 (#74): turned off while pending -> REQUESTS_OFF on accept, decline and cancel; nothing changes', async () => {
    const { data } = await send(CLASSMATE.kerem);
    db.projects.find((p) => p.id === OPEN)!.findTeammates = 'off';
    for (const answer of [accept(AYLA_PENDING), decline(AYLA_PENDING), cancel(data.id)])
      expect(await failure(answer)).toMatchObject({ status: 409, code: 'REQUESTS_OFF' });
    const statuses = db.teammateRequests
      .filter((r) => r.id === AYLA_PENDING || r.id === data.id)
      .map((r) => r.status);
    expect(statuses).toEqual(['pending', 'pending']);
  });

  it('REQ-26 (#74): REQUESTS_CLOSED is the safety net; no longer pending still answers REQUEST_NOT_PENDING first', async () => {
    const { data } = await send(CLASSMATE.kerem);
    await cancel(data.id);
    db.projects.find((p) => p.id === OPEN)!.findTeammates = 'read_only'; // pending, but not expired
    expect(await failure(accept(AYLA_PENDING))).toMatchObject({
      status: 409,
      code: 'REQUESTS_CLOSED',
    });
    expect(await failure(cancel(data.id))).toMatchObject({
      code: 'REQUEST_NOT_PENDING',
      details: { status: 'cancelled' },
    });
  });
});

describe('Find Teammates mock: the lock (REQ-26)', () => {
  it("lockProject() also locks the instructor's view of the project (review on #64)", async () => {
    resetMockDb('instructor');
    lockProject(OPEN);
    const view = await unwrap(client.GET('/projects/{projectId}', project(OPEN)));
    expect(view).toMatchObject({ state: 'locked', lockedAt: expect.any(String) });
  });
});

describe('Find Teammates mock: demo classmates for E2E-4', () => {
  const demo = (n: number) => `demo.student${n}@std.medipol.edu.tr`;
  const logIn = (email: string) =>
    unwrap(client.POST('/auth/login', { body: { email, password: 'longenough' } }));
  const latest = async () => (await unwrap(client.GET('/notifications'))).items[0];

  it('a demo address signs in as that student', async () => {
    expect(await logIn(demo(2))).toMatchObject({
      id: DEMO_STUDENT[2].id,
      fullName: 'Demo Student 2',
      role: 'student',
    });
  });

  it('a classmate on the class list is recommended; send and accept notify the other side', async () => {
    resetMockDb('instructor');
    await unwrap(
      client.POST('/projects/{projectId}/class-list', {
        ...project(OPEN),
        body: { emails: [demo(1), demo(2)] },
      }),
    );
    await logIn(demo(1));
    completeProfile();
    const names = (await recommendations()).recommendations.map((c) => c.fullName);
    expect(names).toContain('Demo Student 2');
    expect(names).not.toContain('Demo Student 3'); // not on the class list

    const { data } = await send(DEMO_STUDENT[2].id);
    await logIn(demo(2));
    expect(await latest()).toMatchObject({
      type: 'request_received',
      payload: { otherStudentName: 'Demo Student' },
    });
    await accept(data.id);

    await logIn(demo(1));
    expect(await latest()).toMatchObject({
      type: 'request_accepted',
      payload: { otherStudentName: 'Demo Student 2' },
    });
  });
});
