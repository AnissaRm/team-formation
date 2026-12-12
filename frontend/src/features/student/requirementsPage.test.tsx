import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { setRequirements } from '../../mocks/requirements';
import { server } from '../../mocks/server';
import { renderStudent } from './renderStudent';

// Requirements page, read-only part (D25; Figma frames 12 / 12b; REQ-8, REQ-12, USE-5).
// Seed: the open project (901) asks for React advanced, SQL intermediate and Front-End Developer;
// the locked one (902) for SQL intermediate, Python beginner, Back-End Developer and Tester.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const UNKNOWN = '00000000-0000-4000-8000-000000000999';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A complete profile: React intermediate (below), SQL advanced (covered), Tester (not asked for). */
function completeProfile(change: Partial<Schemas['Profile']> = {}) {
  // The open project stays before its lock date whatever today is (the seed locks on 11 Dec).
  db.projects.find((p) => p.id === OPEN)!.lockAt = '2099-12-31T20:59:00Z';
  db.profile = {
    skills: [
      { skillId: id(102), name: 'React', level: 'intermediate' },
      { skillId: id(103), name: 'SQL', level: 'advanced' },
    ],
    roles: [{ id: id(205), name: 'Tester' }],
    hasExperience: false,
    workingPreferences: null,
    slots: [14, 15, 16],
    isComplete: true,
    versionNo: 1,
    savedAt: '2026-12-01T10:00:00Z',
    ...change,
  };
}

async function open(projectId = OPEN, setup: () => void = completeProfile) {
  const user = userEvent.setup();
  renderStudent(`/student/projects/${projectId}/requirements`, { setup });
  await screen.findByRole('heading', { level: 1, name: /next to your/ });
  return user;
}

const skills = () => screen.getByRole('region', { name: 'Required skills' });
const roles = () => screen.getByRole('region', { name: 'Preferred roles' });
const row = (region: HTMLElement, name: string) =>
  within(region).getByRole('rowheader', { name }).closest('tr')!;

describe('Requirements page (D25)', () => {
  it('D25: shows each required skill and preferred role on its own row with its status', async () => {
    await open();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'What this project asks for, next to your profile',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/^Only add what's true\. Changes save to your one profile/),
    ).toBeVisible();
    for (const header of ['Skill', 'Project needs', 'Your profile', 'Status'])
      expect(within(skills()).getByRole('columnheader', { name: header })).toBeInTheDocument();

    const react = within(row(skills(), 'React'));
    expect(react.getByText('Advanced')).toBeVisible();
    expect(react.getByText('Intermediate')).toBeVisible();
    expect(react.getByText('Below the level')).toBeVisible();

    const sql = within(row(skills(), 'SQL'));
    expect(sql.getByText('Covered')).toBeVisible();

    for (const header of ['Role', 'Per team', 'Status'])
      expect(within(roles()).getByRole('columnheader', { name: header })).toBeInTheDocument();
    const frontEnd = within(row(roles(), 'Front-End Developer'));
    expect(frontEnd.getByText('1')).toBeVisible();
    expect(frontEnd.getByText('Not chosen')).toBeVisible();
    // D25 is skills and roles only: no experience or shared-hours rows, and no combined score.
    expect(screen.queryByText(/experience|shared hours|score/i)).toBeNull();
  });

  it('D5, REQ-12: incomplete profile: rows show, banner with a link to My Profile', async () => {
    await open(OPEN, () => completeProfile({ isComplete: false, slots: [] }));
    expect(
      screen.getByText(
        "Finish your profile first. This page can't save until your profile is complete.",
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Go to My Profile' })).toHaveAttribute(
      'href',
      '/student/profile',
    );
    expect(within(row(skills(), 'React')).getByText('Below the level')).toBeVisible();
  });

  it('REQ-12 (12b): after the lock the page is read-only and says which profile the project uses', async () => {
    renderStudent(`/student/projects/${LOCKED}/requirements`, { setup: completeProfile });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'What this project asked for, next to your current profile',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /^Profiles locked on .+\. The project uses your profile as saved then\. This page is read-only; changes now count only for future projects\.$/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/^Only add what's true/)).toBeNull();
    expect(within(row(skills(), 'SQL')).getByText('Covered')).toBeVisible();
    expect(within(row(skills(), 'Python')).getByText('Missing')).toBeVisible();
    expect(within(row(roles(), 'Tester')).getByText('Chosen')).toBeVisible();
    expect(within(row(roles(), 'Back-End Developer')).getByText('Not chosen')).toBeVisible();
  });

  it('REQ-12: the lock date passes while the page is open: it turns read-only', async () => {
    await open(OPEN, () => {
      completeProfile();
      db.projects.find((p) => p.id === OPEN)!.lockAt = new Date(Date.now() + 400).toISOString();
    });
    expect(screen.getByText(/^Only add what's true/)).toBeVisible();
    expect(await screen.findByText(/^Profiles locked on/, {}, { timeout: 3000 })).toBeVisible();
    expect(screen.queryByText(/^Only add what's true/)).toBeNull();
  });

  it('A7: a project without requirements says so', async () => {
    await open(OPEN, () => {
      completeProfile();
      setRequirements(OPEN, []);
    });
    expect(screen.getByText('This project has no skill or role requirements.')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('USE-5: loading, then cannot load with Try again', async () => {
    let fail = true;
    server.use(
      http.get('*/api/v1/projects/:projectId', () =>
        fail
          ? HttpResponse.json(
              { error: { code: 'INTERNAL_ERROR', message: 'boom', requestId: 'r1' } },
              { status: 500 },
            )
          : undefined,
      ),
    );
    const user = userEvent.setup();
    renderStudent(`/student/projects/${OPEN}/requirements`, { setup: completeProfile });
    expect(
      await screen.findByRole('status', { name: "Loading the project's requirements…" }),
    ).toBeVisible();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side.');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Required skills' })).toBeVisible();
  });

  it('not available: a project the student is not on (404)', async () => {
    renderStudent(`/student/projects/${UNKNOWN}/requirements`, { setup: completeProfile });
    expect(
      await screen.findByRole('heading', { level: 1, name: "This project isn't available" }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Back to Home' })).toBeVisible();
  });

  it('USE-2 at 360 px: each requirement as a short row, the short intro', async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...wide(query), matches: true })) as typeof wide;
    try {
      await open(OPEN, () => {
        completeProfile();
        setRequirements(
          OPEN,
          [
            { skillId: id(102), minLevel: 'advanced' },
            { skillId: id(100), minLevel: 'beginner' },
          ],
          [{ roleId: id(203), membersNeeded: 2 }],
        );
      });
      expect(
        screen.getByText(/^Changes save to your profile until the lock on .+\.$/),
      ).toBeVisible();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByText('Needs Advanced · you: Intermediate')).toBeVisible();
      expect(screen.getByText('Needs Beginner · you: not in your profile')).toBeVisible();
      expect(screen.getByText('2 per team · not among your roles')).toBeVisible();
    } finally {
      window.matchMedia = wide;
    }
  });

  it('USE-1: Turkish', async () => {
    renderStudent(`/student/projects/${OPEN}/requirements`, {
      setup: () => {
        completeProfile();
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Bu projenin istedikleri ve profiliniz',
      }),
    ).toBeVisible();
    expect(screen.getByText('Seviyenin altında')).toBeVisible();
    expect(screen.getByText('Seçilmedi')).toBeVisible();
  });
});
