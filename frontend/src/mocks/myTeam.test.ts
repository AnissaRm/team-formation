import { beforeEach, describe, expect, it } from 'vitest';
import { client, isApiError, unwrap, type ApiError } from '../api';
import { CLASSMATE, db, resetMockDb } from './db';
import { changeMyTeam, publishMyTeam, removeMeFrom } from './myTeam';

// The View Assigned Team mock follows docs/api/openapi.yaml; each test names its SRS 3.2 flow and REQ.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const UNKNOWN = '00000000-0000-4000-8000-000000000999';

const myTeam = (projectId = LOCKED) =>
  unwrap(client.GET('/projects/{projectId}/my-team', { params: { path: { projectId } } }));

async function failure(call: Promise<unknown>): Promise<Partial<ApiError>> {
  try {
    await call;
  } catch (e) {
    if (!isApiError(e)) throw e;
    return { status: e.status, code: e.code };
  }
  throw new Error('expected an error');
}

describe('mock: View Assigned Team (REQ-27 – 29)', () => {
  beforeEach(() => resetMockDb('student'));

  it('2a: before publication, published=false and no team or draft data (REQ-27)', async () => {
    expect(await myTeam()).toEqual({
      published: false,
      teamNumber: null,
      members: [],
      sharedHours: null,
      sharedSlots: [],
      publishedAt: null,
    });
  });

  it('3: after publication, the current team from the snapshots (REQ-28)', async () => {
    publishMyTeam(LOCKED, '2026-12-12T10:00:00Z');
    const team = await myTeam();
    expect(team.published).toBe(true);
    expect(team.teamNumber).toBe(3);
    expect(team.publishedAt).toBe('2026-12-12T10:00:00Z');
    expect(team.members.map((m) => [m.fullName, m.isMe])).toEqual([
      ['Demo Student', true],
      ['Ayla Demir', false],
      ['Kerem Aydın', false],
      ['Deniz Çelik', false],
    ]);
    const kerem = team.members[2];
    expect(kerem.email).toBe('kerem.aydin@std.medipol.edu.tr');
    expect(kerem.skills.map((s) => [s.name, s.level])).toEqual([
      ['Python', 'advanced'],
      ['SQL', 'intermediate'],
    ]);
    expect(kerem.roles.map((r) => r.name)).toEqual([
      'Back-End Developer',
      'Database Administrator',
    ]);
  });

  it('SEC-3, SEC-4: each teammate carries only the Teammate fields', async () => {
    publishMyTeam(LOCKED);
    for (const member of (await myTeam()).members)
      expect(Object.keys(member).sort()).toEqual(
        ['email', 'fullName', 'isMe', 'roles', 'skills', 'studentId'].sort(),
      );
  });

  it('D5: shared hours leave out incomplete profiles; mine counts once it is complete', async () => {
    publishMyTeam(LOCKED);
    // Ayla [14, 15, 16, 62, 63] and Kerem [14, 34, 35, 88]; Deniz has no profile, mine is empty.
    expect(await myTeam()).toMatchObject({ sharedSlots: [14], sharedHours: 1 });

    Object.assign(db.profile, { slots: [15, 16], isComplete: true });
    expect(await myTeam()).toMatchObject({ sharedSlots: [], sharedHours: 0 });
  });

  it('3b: after Modify Teams, the current team only; former teammates and their emails are gone (REQ-29)', async () => {
    publishMyTeam(LOCKED);
    changeMyTeam(LOCKED, [CLASSMATE.mert, CLASSMATE.zeynep], 5);
    const team = await myTeam();
    expect(team.teamNumber).toBe(5);
    expect(team.members.map((m) => m.fullName)).toEqual([
      'Demo Student',
      'Mert Kaya',
      'Zeynep Arslan',
    ]);
    expect(team.members.map((m) => m.email)).not.toContain('ayla.demir@std.medipol.edu.tr');
  });

  it('publication also shows on the project list (Home links to My Team, REQ-65)', async () => {
    publishMyTeam(LOCKED);
    const list = await unwrap(client.GET('/projects'));
    expect(list.find((p) => p.id === LOCKED)).toMatchObject({
      state: 'published',
      teamsPublished: true,
    });
    expect(list.find((p) => p.id === OPEN)).toMatchObject({ teamsPublished: false });
  });

  it('not available: a removed student, or a project that is not theirs, gets 404 NOT_FOUND', async () => {
    publishMyTeam(LOCKED);
    removeMeFrom(LOCKED);
    expect(await failure(myTeam())).toEqual({ status: 404, code: 'NOT_FOUND' });
    expect(await failure(myTeam(UNKNOWN))).toEqual({ status: 404, code: 'NOT_FOUND' });
  });

  it('SEC-2: an instructor gets 403 FORBIDDEN; nobody signed in gets 401', async () => {
    resetMockDb('instructor');
    expect(await failure(myTeam())).toEqual({ status: 403, code: 'FORBIDDEN' });
    resetMockDb('none');
    expect(await failure(myTeam())).toEqual({ status: 401, code: 'NOT_AUTHENTICATED' });
  });
});
