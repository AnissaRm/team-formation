import { beforeEach, describe, expect, it } from 'vitest';
import { client, isApiError, unwrap, type ApiError } from '../api';
import { CLASSMATE, db, resetMockDb } from './db';
import { addToClassList } from './projects';
import { buildConfiguration } from './teams';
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
    // Class-list order, as from the endpoint (#97): the page puts "You" first.
    expect(team.members.map((m) => [m.fullName, m.isMe])).toEqual([
      ['Ayla Demir', false],
      ['Kerem Aydın', false],
      ['Deniz Çelik', false],
      ['Demo Student', true],
    ]);
    const kerem = team.members[1];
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
      'Mert Kaya',
      'Zeynep Arslan',
      'Demo Student',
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
  it('REQ-28, D5: an incomplete profile gives empty skills and roles, as from the endpoint (#97)', async () => {
    publishMyTeam(LOCKED);
    const ayla = db.classmates.find((c) => c.studentId === CLASSMATE.ayla)!;
    ayla.complete = false; // Ayla's skills and roles stay in her profile, but it is not complete
    Object.assign(db.profile, {
      skills: [{ skillId: 'x', name: 'SQL', level: 'beginner' }],
      isComplete: false,
    });
    const team = await myTeam();
    for (const name of ['Ayla Demir', 'Demo Student'])
      expect(team.members.find((m) => m.fullName === name)).toMatchObject({
        skills: [],
        roles: [],
      });
  });

  it('REQ-28: skills and roles come sorted by name, case ignored (#97)', async () => {
    publishMyTeam(LOCKED);
    const ayla = db.classmates.find((c) => c.studentId === CLASSMATE.ayla)!;
    ayla.skills = [
      { skillId: 's1', name: 'TypeScript', level: 'advanced' },
      { skillId: 's2', name: 'css', level: 'beginner' },
      { skillId: 's3', name: 'React', level: 'intermediate' },
    ];
    ayla.roles = [
      { id: 'r1', name: 'Tester' },
      { id: 'r2', name: 'Back-End Developer' },
    ];
    const member = (await myTeam()).members.find((m) => m.fullName === 'Ayla Demir')!;
    expect(member.skills.map((s) => s.name)).toEqual(['css', 'React', 'TypeScript']);
    expect(member.roles.map((r) => r.name)).toEqual(['Back-End Developer', 'Tester']);
  });

  it('published but not placed: teamNumber null and no members, never a team (#97)', async () => {
    Object.assign(db.projectDetails[LOCKED], { maxTeamSize: 3 });
    db.configurations[LOCKED] = buildConfiguration(LOCKED); // the class list, without the demo student
    publishMyTeam(LOCKED, '2026-12-12T10:00:00Z');
    expect(await myTeam()).toEqual({
      published: true,
      teamNumber: null,
      members: [],
      sharedHours: null,
      sharedSlots: [],
      publishedAt: '2026-12-12T10:00:00Z',
    });
  });
});

describe('mock: View Assigned Team follows the published teams (E2E-7, REQ-28, REQ-29)', () => {
  const demo = (n: number) => `demo.student${n}@std.medipol.edu.tr`;
  const signIn = (n: number) => {
    db.session = { ...db.accounts[demo(n)] };
  };
  const emails = async () => (await myTeam()).members.map((m) => m.email);

  beforeEach(() => {
    resetMockDb('student');
    // 6 students in teams of up to 3: the class list order puts students 1 and 2 in one team,
    // 3 and 4 in the other (the mock deals members round-robin); two more without an account fill them.
    Object.assign(db.projectDetails[LOCKED], { maxTeamSize: 3 });
    addToClassList(LOCKED, [demo(1), demo(3), demo(2), demo(4)]);
    db.projectDetails[LOCKED].counts.students = 6; // after adding: the list sets the count
    db.configurations[LOCKED] = buildConfiguration(LOCKED);
    publishMyTeam(LOCKED);
  });

  it("3: each student sees their own published team and only their teammates' emails", async () => {
    signIn(1);
    const first = await myTeam();
    // The published team's order (class-list order on the endpoint), "You" wherever it falls.
    expect(first.members.map((m) => [m.fullName, m.isMe])).toEqual(
      expect.arrayContaining([
        ['Demo Student', true],
        ['Demo Student 2', false],
      ]),
    );
    expect(first.members).toHaveLength(3);
    expect(await emails()).toEqual(expect.arrayContaining([demo(1), demo(2)]));
    expect(await emails()).not.toEqual(expect.arrayContaining([demo(3)]));
    expect(await emails()).not.toContain(demo(4));

    signIn(4);
    const other = await myTeam();
    expect(other.teamNumber).not.toBe(first.teamNumber);
    expect(other.members.find((m) => m.isMe)).toMatchObject({ fullName: 'Demo Student 4' });
    expect(await emails()).toContain(demo(3));
    expect(await emails()).not.toContain(demo(1));
    expect(await emails()).not.toContain(demo(2));
  });

  it('REQ-28, D5: profiles come from each account; no account means no skills or roles and no hours', async () => {
    signIn(4);
    const team = await myTeam();
    const three = team.members.find((m) => m.email === demo(3))!;
    expect(three.skills.map((s) => [s.name, s.level])).toEqual([['SQL', 'intermediate']]);
    expect(three.roles.map((r) => r.name)).toEqual(['Back-End Developer']);
    const noAccount = team.members.find((m) => !m.email.startsWith('demo.'))!;
    expect(noAccount).toMatchObject({ skills: [], roles: [] });
    // Students 3 and 4 share every slot; the member without a profile is left out (D5).
    expect(team).toMatchObject({ sharedSlots: [9, 10, 34], sharedHours: 3 });
  });

  it("3b: after Modify Teams moves a student, they see the new team; former teammates' emails are gone", async () => {
    signIn(4);
    const before = await myTeam();
    const config = db.configurations[LOCKED];
    const from = config.teams.find((t) => t.members.some((m) => m.email === demo(4)))!;
    const to = config.teams.find((t) => t !== from)!;
    const moved = from.members.find((m) => m.email === demo(4))!;
    from.members = from.members.filter((m) => m !== moved);
    to.members = [...to.members, moved];

    const after = await myTeam();
    expect(after.teamNumber).toBe(to.number);
    expect(after.teamNumber).not.toBe(before.teamNumber);
    expect(await emails()).toEqual(expect.arrayContaining([demo(1), demo(2), demo(4)]));
    expect(await emails()).not.toContain(demo(3));
  });
});
