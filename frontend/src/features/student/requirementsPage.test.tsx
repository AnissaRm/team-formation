import { notifications } from '@mantine/notifications';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { setRequirements } from '../../mocks/requirements';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { renderStudent } from './renderStudent';

// Requirements page (D25; Figma frames 12 / 12b; REQ-8, REQ-9, REQ-12, USE-5, REL-2, REL-3).
// Seed: the open project (901) asks for React advanced, SQL intermediate and Front-End Developer;
// the locked one (902) for SQL intermediate, Python beginner, Back-End Developer and Tester.

const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const UNKNOWN = '00000000-0000-4000-8000-000000000999';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROFILE = '*/api/v1/profile';

afterEach(() => notifications.clean());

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
    expect(react.getByRole('button', { name: 'Raise to Advanced: React' })).toHaveTextContent(
      'Raise to Advanced',
    );

    const sql = within(row(skills(), 'SQL'));
    expect(sql.getByText('Covered')).toBeVisible();
    expect(sql.queryByRole('button')).toBeNull(); // nothing to add when covered

    for (const header of ['Role', 'Per team', 'Status'])
      expect(within(roles()).getByRole('columnheader', { name: header })).toBeInTheDocument();
    const frontEnd = within(row(roles(), 'Front-End Developer'));
    expect(frontEnd.getByText('1')).toBeVisible();
    expect(frontEnd.getByText('Not chosen')).toBeVisible();
    expect(
      frontEnd.getByRole('button', { name: 'Add role: Front-End Developer' }),
    ).toHaveTextContent('Add role');
    // D25 is skills and roles only: no experience or shared-hours rows, and no combined score.
    expect(screen.queryByText(/experience|shared hours|score/i)).toBeNull();
  });

  it('REQ-8, REL-3: Raise to the level saves the whole profile and shows the saved row', async () => {
    let body: Schemas['ProfileInput'] | undefined;
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT' && request.url.endsWith('/profile'))
        body = (await request.clone().json()) as Schemas['ProfileInput'];
    });
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Raise to Advanced: React' }));

    await waitFor(() => expect(within(row(skills(), 'React')).getByText('Covered')).toBeVisible());
    expect(within(row(skills(), 'React')).queryByRole('button')).toBeNull();
    expect(body).toEqual({
      skills: [
        { skillId: id(102), level: 'advanced' },
        { skillId: id(103), level: 'advanced' },
      ],
      roleIds: [id(205)],
      hasExperience: false,
      workingPreferences: null,
      slots: [14, 15, 16],
    });
    expect(db.profile.skills.find((s) => s.name === 'React')?.level).toBe('advanced');
    expect((await screen.findByText('Profile saved')).closest('[role=alert]')).not.toBeNull();
    // USE-3: the pressed button is gone; the focus is on its row, which reads the new status.
    expect(row(skills(), 'React')).toHaveFocus();
    server.events.removeAllListeners();
  });

  it('REQ-9: Add to my profile adds a missing skill from the shared list at the level', async () => {
    const user = await open(OPEN, () => {
      completeProfile();
      setRequirements(OPEN, [{ skillId: id(100), minLevel: 'beginner' }]);
    });
    const python = within(row(skills(), 'Python'));
    expect(python.getByText('Not in your profile')).toBeVisible();
    expect(python.getByText('Missing')).toBeVisible();
    await user.click(python.getByRole('button', { name: 'Add to my profile: Python, Beginner' }));

    await waitFor(() => expect(within(row(skills(), 'Python')).getByText('Covered')).toBeVisible());
    expect(within(row(skills(), 'Python')).getAllByText('Beginner')).toHaveLength(2); // needs and yours
    expect(db.profile.skills.map((s) => s.name)).toEqual(['React', 'SQL', 'Python']);
  });

  it('REQ-9: Add role adds the preferred role to the profile', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add role: Front-End Developer' }));
    await waitFor(() =>
      expect(within(row(roles(), 'Front-End Developer')).getByText('Chosen')).toBeVisible(),
    );
    expect(db.profile.roles.map((r) => r.name)).toEqual(['Tester', 'Front-End Developer']);
  });

  it('REL-2: while one change saves, every other add / raise button waits', async () => {
    server.use(
      http.put(PROFILE, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Raise to Advanced: React' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Raise to Advanced: React' })).toBeDisabled(),
    );
    expect(screen.getByRole('button', { name: 'Add role: Front-End Developer' })).toBeDisabled();
  });

  it('save failed: error banner, nothing changed, Try again sends the same change, Close hides it', async () => {
    let fail = true;
    server.use(
      http.put(PROFILE, () =>
        fail
          ? HttpResponse.json(
              { error: { code: 'INTERNAL_ERROR', message: 'boom', requestId: 'r1' } },
              { status: 500 },
            )
          : undefined,
      ),
    );
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Raise to Advanced: React' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side. Try again in a moment.');
    expect(within(row(skills(), 'React')).getByText('Below the level')).toBeVisible();
    expect(db.profile.skills.find((s) => s.name === 'React')?.level).toBe('intermediate');
    expect(row(skills(), 'React')).toHaveFocus(); // USE-3: not lost with the disabled button

    await user.click(within(alert).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(row(skills(), 'React')).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Raise to Advanced: React' }));
    fail = false;
    await user.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(within(row(skills(), 'React')).getByText('Covered')).toBeVisible());
    expect(screen.queryByText(/Something went wrong on our side/)).toBeNull(); // the toast is an alert too
  });

  it('D5, REQ-12: incomplete profile: rows show, banner with a link to My Profile, no buttons', async () => {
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
    expect(screen.queryByRole('button', { name: /Raise|Add/ })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Action' })).toBeNull();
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
    expect(screen.queryByRole('button', { name: /Raise|Add/ })).toBeNull();
  });

  it('REQ-12: the lock date passes while the page is open: it turns read-only', async () => {
    await open(OPEN, () => {
      completeProfile();
      db.projects.find((p) => p.id === OPEN)!.lockAt = new Date(Date.now() + 400).toISOString();
    });
    expect(screen.getByRole('button', { name: 'Raise to Advanced: React' })).toBeEnabled();
    const note = await screen.findByText(/^Profiles locked on/, {}, { timeout: 3000 });
    expect(note.closest('[role=status]')).not.toBeNull(); // USE-3: announced
    expect(screen.queryByRole('button', { name: /Raise|Add/ })).toBeNull();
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
    expect(screen.getByRole('heading', { level: 1, name: 'Requirements' })).toBeInTheDocument(); // USE-3
    // One spaced container, as in the other states (Safa, #115).
    expect(document.querySelectorAll('.ek-req')).toHaveLength(1);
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
    // USE-3: it navigates, so it is a link (Safa, #103).
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/student');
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
      expect(screen.getByRole('button', { name: 'Raise to Advanced: React' })).toBeVisible();
    } finally {
      window.matchMedia = wide;
    }
  });

  it('USE-1: Turkish', async () => {
    renderStudent(`/student/projects/${OPEN}/requirements`, {
      setup: () => {
        completeProfile();
        setRequirements(
          OPEN,
          [
            { skillId: id(102), minLevel: 'advanced' },
            { skillId: id(100), minLevel: 'beginner' },
          ],
          [{ roleId: id(203), membersNeeded: 1 }],
        );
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
    // USE-3: each name starts with the visible text.
    expect(
      screen.getByRole('button', { name: 'İleri seviyesine yükselt: React' }),
    ).toHaveTextContent('İleri seviyesine yükselt');
    expect(
      screen.getByRole('button', { name: 'Profilime ekle: Python, Başlangıç' }),
    ).toHaveTextContent('Profilime ekle');
    expect(screen.getByRole('button', { name: 'Rol ekle: Front-End Developer' })).toHaveTextContent(
      'Rol ekle',
    );
    expect(screen.getByText('Seçilmedi')).toBeVisible();
  });

  it('D25, USE-5: on Find teammates, a failed project query only hides the sidebar badge, no toast', async () => {
    let calls = 0;
    server.use(
      http.get('*/api/v1/projects/:projectId', () => {
        calls += 1;
        return HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 });
      }),
    );
    renderApp(`/student/projects/${OPEN}/teammates`, { role: 'student' });
    // The seed locks on 11 Dec; before any answer, move the date so the sidebar asks for the badge.
    db.projects.find((p) => p.id === OPEN)!.lockAt = '2099-12-31T20:59:00Z';
    await waitFor(() => expect(calls).toBeGreaterThan(0));
    expect(await screen.findByRole('link', { name: 'Requirements' })).toBeInTheDocument();
    await delay(100);
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('G5: the project title in the eyebrow keeps its own case, in EN and TR', async () => {
    await open();
    const name = screen.getByText('Software Engineering Term Project', {
      selector: '.ek-req-eyebrow-name',
    });
    expect(name.closest('.ek-req-eyebrow')).toHaveTextContent(
      'SE 301 · Software Engineering Term Project',
    );
  });

  it('G5: in Turkish the title is not uppercased with the eyebrow', async () => {
    renderStudent(`/student/projects/${OPEN}/requirements`, {
      setup: () => {
        completeProfile();
        db.session = { ...db.session!, language: 'tr' };
      },
    });
    await screen.findByRole('heading', { level: 1, name: 'Bu projenin istedikleri ve profiliniz' });
    // The CSS keeps .ek-req-eyebrow-name out of text-transform: uppercase.
    expect(
      screen.getByText('Software Engineering Term Project', { selector: '.ek-req-eyebrow-name' }),
    ).toBeVisible();
  });
});
