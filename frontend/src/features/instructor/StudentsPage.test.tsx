import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db, MOCK_STUDENT } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';

// Students page (Figma frame 22) and one student's full profile (SEC-3).
const OPEN = '00000000-0000-4000-8000-000000000901'; // before its lock date
const LOCKED = '00000000-0000-4000-8000-000000000902'; // after it
const url = (path: string) => `*/api/v1${path}`;
const main = () => within(screen.getByRole('main'));

const entry = (n: number, email: string, extra: Partial<Schemas['ClassListEntry']> = {}) => ({
  id: `00000000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`,
  email,
  fullName: null,
  registered: false,
  profileStatus: 'none' as const,
  addedAt: '2026-11-20T09:00:00Z',
  ...extra,
});
const DEMO2 = entry(1, 'demo.student2@std.medipol.edu.tr', {
  fullName: 'Demo Student 2',
  registered: true,
  profileStatus: 'complete',
});
const NEW = entry(2, 'new.student@std.medipol.edu.tr');
const OWN = entry(3, 'demo.student1@std.medipol.edu.tr', {
  fullName: MOCK_STUDENT.fullName,
  registered: true,
  profileStatus: 'complete',
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-09T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

function open(projectId: string, path = '') {
  const view = renderApp(`/instructor/projects/${projectId}/students${path}`, {
    role: 'instructor',
  });
  db.classLists[projectId] = [DEMO2, NEW, OWN];
  return view;
}

describe('Students page (Figma frame 22)', () => {
  it('lists the class list with account and profile status, and links each profile', async () => {
    open(OPEN);
    const list = await screen.findByRole('list', { name: 'Students' });
    expect(screen.getByText('3 on the class list')).toBeInTheDocument();
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Demo Student 2')).toBeInTheDocument();
    expect(
      within(rows[0]).getByText('demo.student2@std.medipol.edu.tr · Registered'),
    ).toBeInTheDocument();
    expect(within(rows[0]).getByText('Complete')).toBeInTheDocument();
    expect(within(rows[1]).getByText('new.student@std.medipol.edu.tr')).toBeInTheDocument();
    expect(within(rows[1]).getByText('No account yet')).toBeInTheDocument();
    expect(within(rows[1]).getByText('No profile')).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole('link', { name: 'View the profile of Demo Student 2' }),
    ).toHaveAttribute('href', `/instructor/projects/${OPEN}/students/${DEMO2.id}`);
    // Adding stays on the project page.
    expect(main().getByRole('link', { name: 'Add students' })).toHaveAttribute(
      'href',
      `/instructor/projects/${OPEN}`,
    );
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
    expect(await nav.findByRole('link', { name: 'Students' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('shows placeholders while loading, then an error with Try again', async () => {
    server.use(http.get(url('/projects/:projectId/class-list'), () => HttpResponse.error()));
    open(OPEN);
    await screen.findByRole('main');
    expect(await main().findByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    const alert = await main().findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent('Cannot reach the server.');
    server.resetHandlers();
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Students' })).toBeInTheDocument();
  });

  it('says how to add students when the class list is empty', async () => {
    renderApp(`/instructor/projects/${OPEN}/students`, { role: 'instructor' });
    expect(
      await screen.findByText(
        "No students yet. Add their addresses on the project's Overview page.",
      ),
    ).toBeInTheDocument();
  });

  it('has no Add students once the teams are published', async () => {
    open(OPEN);
    db.projectDetails[OPEN].state = 'published';
    await screen.findByRole('list', { name: 'Students' });
    expect(main().queryByRole('link', { name: 'Add students' })).not.toBeInTheDocument();
  });
});

describe('Full profile of one student (SEC-3)', () => {
  it('opens from the list: the live profile before the lock date', async () => {
    const user = userEvent.setup();
    open(OPEN);
    await user.click(
      await screen.findByRole('link', { name: 'View the profile of Demo Student 2' }),
    );
    const profile = await screen.findByRole('region', { name: 'Demo Student 2' });
    expect(
      within(profile).getByText(/^Live profile\. The student can still change it/),
    ).toBeInTheDocument();
    expect(within(profile).getByText('JavaScript · Advanced')).toBeInTheDocument();
    expect(within(profile).getByText('Front-End Developer')).toBeInTheDocument();
    expect(within(profile).getByText('Yes')).toBeInTheDocument();
    expect(
      within(profile).getByRole('grid', { name: 'Free hours of Demo Student 2' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: '← Students' }));
    expect(await screen.findByRole('list', { name: 'Students' })).toBeInTheDocument();
  });

  it('shows the snapshot and when it was saved after the lock date', async () => {
    open(LOCKED, `/${DEMO2.id}`);
    const profile = await screen.findByRole('region', { name: 'Demo Student 2' });
    expect(
      within(profile).getByText(/^Snapshot from the profile lock, saved 18 Nov 2026/),
    ).toBeInTheDocument();
  });

  it('shows the working preferences, which only instructors see (D21)', async () => {
    open(OPEN, `/${OWN.id}`);
    db.profile = {
      ...db.profile,
      skills: [{ skillId: db.skills[0].id, name: 'Python', level: 'beginner' }],
      roles: [],
      hasExperience: false,
      workingPreferences: 'Evenings, online first.',
      slots: [9],
      isComplete: true,
      versionNo: 1,
      savedAt: '2026-12-01T10:00:00Z',
    };
    const profile = await screen.findByRole('region', { name: MOCK_STUDENT.fullName });
    expect(within(profile).getByText('Evenings, online first.')).toBeInTheDocument();
    expect(within(profile).getByText('No')).toBeInTheDocument();
    expect(within(profile).getByText('Not given')).toBeInTheDocument(); // roles
  });

  it('says when the student has not saved a profile yet', async () => {
    open(OPEN, `/${NEW.id}`);
    const profile = await screen.findByRole('region', {
      name: 'new.student@std.medipol.edu.tr',
    });
    expect(
      within(profile).getByText('This student has not saved a profile yet.'),
    ).toBeInTheDocument();
    expect(within(profile).queryByText('Skills')).not.toBeInTheDocument();
  });

  it('shows Not found for a student who is not on this class list', async () => {
    open(OPEN, '/00000000-0000-4000-8000-000000000799');
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
