import { beforeEach, describe, expect, it } from 'vitest';
import { client, isApiError, unwrap, type Schemas } from '../api';
import { db, resetMockDb } from './db';

// The profile mock follows docs/api/openapi.yaml (GET/PUT /profile, GET /profile/project-snapshots).

const valid = (): Schemas['ProfileInput'] => ({
  skills: [{ skillId: db.skills[0].id, level: 'advanced' }],
  roleIds: [db.teamRoles[0].id],
  hasExperience: false,
  workingPreferences: 'On campus after 16:00',
  slots: [8, 62, 165], // Monday 08:00, Wednesday 14:00, Sunday 21:00
});

async function putProblems(body: unknown): Promise<Record<string, string>> {
  try {
    await unwrap(client.PUT('/profile', { body: body as Schemas['ProfileInput'] }));
  } catch (error) {
    if (isApiError(error) && error.status === 422) return error.fields;
    throw error;
  }
  throw new Error('expected 422');
}

beforeEach(() => resetMockDb('student'));

describe('profile mock (REQ-8 – 13)', () => {
  it('first time: GET /profile is empty (lists empty, nulls, not complete)', async () => {
    const profile = await unwrap(client.GET('/profile'));
    expect(profile).toMatchObject({ skills: [], roles: [], hasExperience: null, slots: [] });
    expect(profile.isComplete).toBe(false);
    expect(profile.versionNo).toBeNull();
  });

  it('PUT saves a version and GET returns it; open projects now count the profile as complete', async () => {
    const saved = await unwrap(client.PUT('/profile', { body: valid() }));
    expect(saved.versionNo).toBe(1);
    expect(saved.savedAt).toMatch(/Z$/);
    expect(saved.isComplete).toBe(true);
    expect(saved.skills[0]).toMatchObject({ name: db.skills[0].name, level: 'advanced' });
    expect(await unwrap(client.GET('/profile'))).toEqual(saved);
    const projects = (await unwrap(client.GET('/projects'))) as Schemas['StudentProjectListItem'][];
    expect(projects.find((p) => p.state === 'open')?.profileComplete).toBe(true);
  });

  it('saving the same profile again creates no new version', async () => {
    await unwrap(client.PUT('/profile', { body: valid() }));
    const again = await unwrap(client.PUT('/profile', { body: valid() }));
    expect(again.versionNo).toBe(1);
  });

  it('6a: an empty profile gets 422 with every required field named, and nothing is saved', async () => {
    const problems = await putProblems({ skills: [], roleIds: [], slots: [] });
    expect(problems).toEqual({
      skills: 'REQUIRED',
      roleIds: 'REQUIRED',
      hasExperience: 'REQUIRED',
      slots: 'REQUIRED',
    });
    expect((await unwrap(client.GET('/profile'))).versionNo).toBeNull();
  });

  it('422 problem codes: DUPLICATE, NOT_IN_LIST, OUT_OF_RANGE, TOO_LONG', async () => {
    const skill = db.skills[0].id;
    expect(
      await putProblems({
        ...valid(),
        skills: [
          { skillId: skill, level: 'beginner' },
          { skillId: skill, level: 'advanced' },
        ],
      }),
    ).toEqual({ skills: 'DUPLICATE' });
    expect(await putProblems({ ...valid(), roleIds: ['not-a-role'] })).toEqual({
      roleIds: 'NOT_IN_LIST',
    });
    // 07:00 and 22:00 on Monday are outside the 08:00–22:00 grid (D3).
    expect(await putProblems({ ...valid(), slots: [7] })).toEqual({ slots: 'OUT_OF_RANGE' });
    expect(await putProblems({ ...valid(), slots: [22] })).toEqual({ slots: 'OUT_OF_RANGE' });
    expect(await putProblems({ ...valid(), workingPreferences: 'x'.repeat(1001) })).toEqual({
      workingPreferences: 'TOO_LONG',
    });
  });

  it('PUT without X-Requested-With is FORBIDDEN', async () => {
    const response = await fetch(new URL('/api/v1/profile', window.location.origin), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(valid()),
    });
    expect(response.status).toBe(403);
  });

  it('instructors get FORBIDDEN on the student profile', async () => {
    resetMockDb('instructor');
    await expect(unwrap(client.GET('/profile'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('REQ-13: snapshots show the lock date per project and the saved version only after the lock', async () => {
    const rows = await unwrap(client.GET('/profile/project-snapshots'));
    const open = rows.find((r) => !r.locked);
    const locked = rows.find((r) => r.locked);
    expect(open?.snapshotSavedAt).toBeNull();
    expect(locked?.snapshotSavedAt).toBe('2026-11-18T10:00:00Z');
    expect(locked?.lockAt).toBeTruthy();
  });
});
