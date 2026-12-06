import { beforeEach, describe, expect, it } from 'vitest';
import { client, unwrap } from '../api';
import { db, MOCK_STUDENT, resetMockDb } from './db';

// REQ-39 in the mock: a student added to a class list gets an "added to project" notification,
// which only that address sees (E2E-3 checks it in the browser).

const PROJECT = '00000000-0000-4000-8000-000000000901';

beforeEach(() => resetMockDb('instructor'));

describe('notifications mock', () => {
  it('notifies only the added student', async () => {
    const before = (await unwrap(client.GET('/notifications'))).items.length;
    await unwrap(
      client.POST('/projects/{projectId}/class-list', {
        params: { path: { projectId: PROJECT } },
        body: { emails: [MOCK_STUDENT.email, 'other@std.medipol.edu.tr'] },
      }),
    );
    // the instructor sees nothing new
    expect((await unwrap(client.GET('/notifications'))).items).toHaveLength(before);

    db.session = { ...MOCK_STUDENT };
    const list = await unwrap(client.GET('/notifications'));
    expect(list.items).toHaveLength(before + 1);
    expect(list.items[0]).toMatchObject({
      type: 'added_to_project',
      projectId: PROJECT,
      payload: { projectTitle: 'Software Engineering Term Project' },
      readAt: null,
    });

    // marking all as read touches only the student's own notifications
    await client.POST('/notifications/read-all');
    const others = db.notifications.filter(
      (n) => db.notificationRecipients[n.id] === 'other@std.medipol.edu.tr',
    );
    expect(others[0].readAt).toBeNull();
  });
});
