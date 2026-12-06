import { beforeEach, describe, expect, it } from 'vitest';
import { client, unwrap } from '../api';
import { db, resetMockDb } from './db';
import { buildConfiguration } from './teams';

// D34: every change to a configuration saves it as revision + 1; a first draft is revision 1.

let PROJECT = '';

beforeEach(() => {
  resetMockDb('instructor');
  PROJECT = db.projects[0].id;
});

describe('teams mock revisions (D34)', () => {
  it('a first draft is revision 1 and generating again gives old + 1', () => {
    db.configurations[PROJECT] = buildConfiguration(PROJECT);
    expect(db.configurations[PROJECT].revision).toBe(1);
    db.configurations[PROJECT] = buildConfiguration(PROJECT);
    expect(db.configurations[PROJECT].revision).toBe(2);
  });

  it('adding or removing a student after generation is old + 1 each time', async () => {
    db.configurations[PROJECT] = buildConfiguration(PROJECT);
    await unwrap(
      client.POST('/projects/{projectId}/class-list', {
        params: { path: { projectId: PROJECT } },
        body: { emails: ['late.student@std.medipol.edu.tr'] },
      }),
    );
    expect(db.configurations[PROJECT].revision).toBe(2);

    const added = db.classLists[PROJECT].find((e) => e.email === 'late.student@std.medipol.edu.tr');
    await unwrap(
      client.DELETE('/projects/{projectId}/class-list/{entryId}', {
        params: { path: { projectId: PROJECT, entryId: added!.id } },
      }),
    );
    expect(db.configurations[PROJECT].revision).toBe(3);
  });
});
