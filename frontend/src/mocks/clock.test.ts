import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client, unwrap } from '../api';
import { DEMO_STUDENT, MOCK_STUDENT, db, resetMockDb } from './db';

// The lock date passing on its own (src/mocks/clock.ts; REQ-14, REQ-26, REQ-41), used by E2E-5.

const SEEDED_OPEN = '00000000-0000-4000-8000-000000000901';
const NOW = new Date('2026-12-01T09:00:00Z');
const LOCK_AT = '2026-12-05T20:59:00Z';

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetMockDb('instructor');
});
afterEach(() => vi.useRealTimers());

async function createProject(requestsEnabled = true) {
  const created = await unwrap(
    client.POST('/projects', {
      params: { header: { 'Idempotency-Key': `clock-${requestsEnabled}` } },
      body: {
        title: 'Clock test',
        courseName: 'SE 302',
        minTeamSize: 2,
        maxTeamSize: 3,
        lockAt: LOCK_AT,
        requestsEnabled,
        maxLinks: requestsEnabled ? 2 : null,
        emails: ['demo.student2@std.medipol.edu.tr'],
      },
    }),
  );
  return created.id;
}

const project = (projectId: string) =>
  unwrap(client.GET('/projects/{projectId}', { params: { path: { projectId } } }));

describe('mock clock: the lock date passes on its own', () => {
  it('locks a project created in the app once its lock date has passed, and expires pending requests', async () => {
    const id = await createProject();
    db.teammateRequests.push({
      id: 'pending-at-lock',
      projectId: id,
      senderId: MOCK_STUDENT.id,
      receiverId: DEMO_STUDENT[2].id,
      status: 'pending',
      createdAt: NOW.toISOString(),
      answeredAt: null,
    });
    expect((await project(id)).state).toBe('open');

    vi.setSystemTime(new Date('2026-12-06T09:00:00Z'));
    expect((await project(id)).state).toBe('locked');
    expect(db.projectDetails[id].lockedAt).toBe(LOCK_AT);
    expect(db.projects.find((p) => p.id === id)?.findTeammates).toBe('read_only');
    expect(db.teammateRequests.find((r) => r.id === 'pending-at-lock')?.status).toBe('expired');
  });

  it('keeps requests "off" off, and leaves the seeded projects as they are', async () => {
    const id = await createProject(false);
    vi.setSystemTime(new Date('2027-06-01T09:00:00Z')); // past every seeded lock date too
    expect((await project(id)).state).toBe('locked');
    expect(db.projects.find((p) => p.id === id)?.findTeammates).toBe('off');
    expect((await project(SEEDED_OPEN)).state).toBe('open');
  });
});
