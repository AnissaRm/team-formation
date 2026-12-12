import { beforeEach, describe, expect, it } from 'vitest';
import { client, isApiError, unwrap, type Schemas } from '../api';
import { db, resetMockDb } from './db';
import { setRequirements } from './requirements';

// The data of the student Requirements page (D25) as the mock serves it: the student view of
// GET /projects/{projectId} with the project's requirements, and PUT /profile saving a change.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const UNKNOWN = '00000000-0000-4000-8000-000000000999';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const studentView = async (projectId: string) =>
  (await unwrap(
    client.GET('/projects/{projectId}', { params: { path: { projectId } } }),
  )) as Schemas['ProjectStudentView'];

beforeEach(() => resetMockDb('student'));

describe('mock: project requirements for the student (D25)', () => {
  it('returns the required skills with their minimum level and the preferred roles', async () => {
    const project = await studentView(OPEN);
    expect(project.skillRequirements.map((s) => [s.name, s.minLevel, s.membersNeeded])).toEqual([
      ['React', 'advanced', 1],
      ['SQL', 'intermediate', 1],
    ]);
    expect(project.roleRequirements.map((r) => [r.name, r.membersNeeded])).toEqual([
      ['Front-End Developer', 1],
    ]);
    expect(project.state).toBe('open');
  });

  it('keeps the requirements after the lock (12b, REQ-12)', async () => {
    const project = await studentView(LOCKED);
    expect(project.state).toBe('locked');
    expect(project.skillRequirements.map((s) => s.name)).toEqual(['SQL', 'Python']);
  });

  it('setRequirements replaces them, empty lists included (A7)', async () => {
    setRequirements(
      OPEN,
      [{ skillId: id(100), minLevel: 'beginner', membersNeeded: 2 }],
      [{ roleId: id(205) }],
    );
    let project = await studentView(OPEN);
    expect(project.skillRequirements).toEqual([
      { skillId: id(100), name: 'Python', minLevel: 'beginner', membersNeeded: 2 },
    ]);
    expect(project.roleRequirements).toEqual([
      { roleId: id(205), name: 'Tester', membersNeeded: 1 },
    ]);

    setRequirements(OPEN, []);
    project = await studentView(OPEN);
    expect(project).toMatchObject({ skillRequirements: [], roleRequirements: [] });
  });

  it('answers 404 for a project the student is not on (not available)', async () => {
    await expect(studentView(UNKNOWN)).rejects.toSatisfy(
      (e) => isApiError(e) && e.status === 404 && e.code === 'NOT_FOUND',
    );
  });

  it('rejects a save from an incomplete profile with 422, nothing saved (REQ-12, D5)', async () => {
    const before = structuredClone(db.profile);
    const call = unwrap(
      client.PUT('/profile', {
        body: {
          skills: [{ skillId: id(100), level: 'beginner' }],
          roleIds: [],
          hasExperience: false,
          workingPreferences: null,
          slots: [],
        },
      }),
    );
    await expect(call).rejects.toSatisfy((e) => isApiError(e) && e.status === 422);
    expect(db.profile).toEqual(before);
  });
});
