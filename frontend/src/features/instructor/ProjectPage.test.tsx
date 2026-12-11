import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { generationPolling } from './generation';

const url = (path: string) => `*/api/v1${path}`;

// Seeded projects (src/mocks/db.ts): 901 is open (48 students), 902 is locked (60 students, 4 – 5).
const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';

const defaultInterval = generationPolling.intervalMs;
beforeEach(() => {
  generationPolling.intervalMs = 10; // poll fast in tests
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  generationPolling.intervalMs = defaultInterval;
  vi.useRealTimers();
});

function openPage(projectId: string) {
  const view = renderApp(`/instructor/projects/${projectId}`, { role: 'instructor' });
  return view;
}

const generateSection = () => screen.getByRole('region', { name: 'Generate teams' });
const classListSection = () => screen.getByRole('region', { name: 'Class list' });

/** Records the body of every POST .../generation-runs, then lets the mock answer. */
function recordGenerationRequests() {
  const bodies: Schemas['GenerationRunRequest'][] = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && request.url.endsWith('/generation-runs'))
      void request
        .clone()
        .json()
        .then((body) => bodies.push(body as Schemas['GenerationRunRequest']));
  });
  return bodies;
}

afterEach(() => server.events.removeAllListeners());

describe('Project page', () => {
  it('shows the project at a glance and its settings', async () => {
    openPage(LOCKED);
    expect(
      await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Profiles locked')).toBeInTheDocument();
    expect(screen.getByText('4 to 5')).toBeInTheDocument();
    expect(screen.getByText('Locks 4 Dec · in 7 days')).toBeInTheDocument();

    const settings = screen.getByRole('region', { name: 'Settings' });
    expect(within(settings).getByText('4 Dec 2026, 23:59 (Istanbul time)')).toBeInTheDocument();
    expect(within(settings).getByText('On, up to 2 per student')).toBeInTheDocument();
    expect(within(settings).getByRole('link', { name: 'Edit settings' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/edit`,
    );
  });

  it('shows the class-list count only once the list is in (part 3 review, frame 22)', async () => {
    server.use(
      http.get(url('/projects/:projectId/class-list'), () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    expect(within(classListSection()).queryByText(/^\d+ students?$/)).not.toBeInTheDocument();
    expect(
      await within(classListSection()).findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument();
    expect(within(classListSection()).queryByText(/^\d+ students?$/)).not.toBeInTheDocument();

    server.resetHandlers();
    await userEvent
      .setup()
      .click(within(classListSection()).getByRole('button', { name: 'Try again' }));
    expect(await within(classListSection()).findByText('60 students')).toBeInTheDocument();
  });

  it('says when teams can be generated before the lock date (2a)', async () => {
    openPage(OPEN);
    await screen.findByRole('heading', { name: 'Software Engineering Term Project', level: 1 });
    expect(
      within(generateSection()).getByText(
        'Teams can be generated after the profile lock date: 11 Dec 2026, 23:59.',
      ),
    ).toBeInTheDocument();
    expect(
      within(generateSection()).queryByRole('button', { name: 'Generate teams' }),
    ).not.toBeInTheDocument();
  });

  it('generates with the chosen importance, polls the run and opens the draft teams', async () => {
    const user = userEvent.setup();
    const bodies = recordGenerationRequests();
    const { router } = openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });

    // Normal by default (REQ-42); experience is not required in this project, so it is not used.
    const hours = within(generateSection()).getByRole('group', { name: 'Shared hours' });
    expect(within(hours).getByRole('radio', { name: 'Normal' })).toBeChecked();
    expect(
      within(generateSection()).getByText(
        'Not used: this project does not require an experienced member.',
      ),
    ).toBeInTheDocument();
    await user.click(within(hours).getByText('High'));

    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));
    expect(await screen.findByText('Generating teams…')).toBeInTheDocument();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`),
    );
    expect(bodies).toEqual([
      {
        importance: {
          requiredSkills: 'normal',
          experience: 'normal',
          preferredRoles: 'normal',
          sharedHours: 'high',
        },
        confirmReplace: false,
      },
    ]);
    expect(Object.values(db.runs)).toHaveLength(1);
    expect(Object.values(db.runs)[0].run.status).toBe('succeeded');
    expect(db.projectDetails[LOCKED].state).toBe('drafted');
  });

  it('asks before replacing an existing draft and sends confirmReplace only then (5a)', async () => {
    const user = userEvent.setup();
    const bodies = recordGenerationRequests();
    openPage(LOCKED);
    db.projectDetails[LOCKED].state = 'drafted';
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });

    expect(
      within(generateSection()).getByRole('link', { name: 'Review draft teams' }),
    ).toHaveAttribute('href', `/instructor/projects/${LOCKED}/teams`);
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate again' }));
    expect(screen.getByText('Replace the current draft?')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Keep current draft' }));
    expect(screen.queryByText('Replace the current draft?')).not.toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.click(within(generateSection()).getByRole('button', { name: 'Generate again' }));
    await user.click(screen.getByRole('button', { name: 'Replace draft and generate' }));
    expect(await screen.findByText('Generating teams…')).toBeInTheDocument();
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].confirmReplace).toBe(true);
  });

  it('closes the replace question when the replaced run cannot start (review on #53)', async () => {
    const user = userEvent.setup();
    openPage(LOCKED);
    db.projectDetails[LOCKED].state = 'drafted';
    db.projectDetails[LOCKED].minTeamSize = 7;
    db.projectDetails[LOCKED].maxTeamSize = 7; // 60 students cannot form teams of 7
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate again' }));
    await user.click(screen.getByRole('button', { name: 'Replace draft and generate' }));

    expect(await screen.findByText('Generation did not start')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change team size' })).toBeInTheDocument();
    expect(screen.queryByText('Replace the current draft?')).not.toBeInTheDocument();
  });

  it('asks for confirmation when the server reports a draft this page did not know about', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(url('/projects/:projectId/generation-runs'), () =>
        HttpResponse.json({ error: { code: 'DRAFT_EXISTS' } }, { status: 409 }),
      ),
    );
    openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));
    expect(await screen.findByText('Replace the current draft?')).toBeInTheDocument();
  });

  it('shows the failure and keeps the draft when the run fails (8b, REQ-48)', async () => {
    const user = userEvent.setup();
    const { router } = openPage(LOCKED);
    db.projectDetails[LOCKED].experienceRequired = true;
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    // Test value of the mock: all four criteria "High" makes the solver fail.
    for (const name of ['Required skills', 'Experience', 'Preferred roles', 'Shared hours']) {
      await user.click(within(screen.getByRole('group', { name })).getByText('High'));
    }
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));

    expect(await screen.findByText('Teams were not generated')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Team generation failed. Your settings and existing draft are unchanged. Try again.',
      ),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}`);
    expect(db.projectDetails[LOCKED].state).toBe('locked');
    // and the instructor can try again
    expect(within(generateSection()).getByRole('button', { name: 'Generate teams' })).toBeEnabled();

    // 8b Retry (part 3 review): the same settings again, from the failure notice.
    await user.click(within(generateSection()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Teams were not generated')).toBeInTheDocument();
    expect(db.projectDetails[LOCKED].state).toBe('locked');
  });

  it('explains a run that failed with TEAM_SIZE_NOT_POSSIBLE and links to the settings', async () => {
    const user = userEvent.setup();
    // The run starts, then fails with the code only: a failed run has no details to fill in.
    server.use(
      http.get(url('/generation-runs/:runId'), ({ params }) =>
        HttpResponse.json({
          id: String(params.runId),
          projectId: LOCKED,
          status: 'failed',
          errorCode: 'TEAM_SIZE_NOT_POSSIBLE',
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
        }),
      ),
    );
    openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));

    expect(await screen.findByText('Teams were not generated')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The class list cannot be split into teams of the chosen size. Change the team size range, then generate again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/undefined|\{\{/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change team size' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/edit`,
    );
  });

  it('names the team sizes that work when the class list cannot be split (6a, D4)', async () => {
    const user = userEvent.setup();
    openPage(LOCKED);
    db.projectDetails[LOCKED].counts.students = 7;
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));

    expect(await screen.findByText('Generation did not start')).toBeInTheDocument();
    expect(
      screen.getByText('7 students cannot form teams of 4–5. Choose a different team size range.'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 to 5')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change team size' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/edit`,
    );
    expect(Object.keys(db.runs)).toHaveLength(0);
  });

  it('follows a run started elsewhere by polling the project', async () => {
    openPage(LOCKED);
    db.projectDetails[LOCKED].state = 'generating';
    expect(
      await screen.findByText(
        'Teams are being generated for this project. The page updates when the draft is ready.',
      ),
    ).toBeInTheDocument();
    db.projectDetails[LOCKED].state = 'drafted';
    expect(
      await screen.findByText('A draft is ready. Students cannot see it yet.'),
    ).toBeInTheDocument();
  });

  it('keeps polling and says so when a status check fails', async () => {
    const user = userEvent.setup();
    let failures = 2;
    server.use(
      http.get(url('/generation-runs/:runId'), () => {
        if (failures > 0) {
          failures -= 1;
          return HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 });
        }
        return undefined; // fall through to the mock
      }),
    );
    const { router } = openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(generateSection()).getByRole('button', { name: 'Generate teams' }));
    expect(
      await screen.findByText('Progress could not be checked. The page keeps trying.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`),
    );
  });

  it('adds students and shows the result the server returned (REQ-31)', async () => {
    const user = userEvent.setup();
    openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    expect(
      await within(classListSection()).findByText(
        'No students yet. Add their addresses above so they can see the project.',
      ),
    ).toBeInTheDocument();

    await user.type(
      within(classListSection()).getByLabelText('Add students'),
      'ali@std.medipol.edu.tr, ayse@std.medipol.edu.tr ali@std.medipol.edu.tr teacher@gmail.com',
    );
    await user.click(within(classListSection()).getByRole('button', { name: 'Add students' }));

    expect(await within(classListSection()).findByText('2 students added.')).toBeInTheDocument();
    expect(
      within(classListSection()).getByRole('list', { name: 'Addresses not added' }),
    ).toHaveTextContent('teacher@gmail.com');
    const table = await within(classListSection()).findByRole('table', {
      name: 'Students on the class list',
    });
    expect(within(table).getByText('ali@std.medipol.edu.tr')).toBeInTheDocument();
    expect(within(table).getAllByText('No account yet')).toHaveLength(2);
    expect(within(table).getAllByText('No profile')).toHaveLength(2);
    expect(within(classListSection()).getByLabelText('Add students')).toHaveValue('');
  });

  it('asks for an address or a file before sending', async () => {
    const user = userEvent.setup();
    openPage(LOCKED);
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(within(classListSection()).getByRole('button', { name: 'Add students' }));
    expect(
      within(classListSection()).getByText('Enter at least one address or choose a CSV file.'),
    ).toBeInTheDocument();
  });

  it('removes a student after confirmation (REQ-38, REQ-40)', async () => {
    const user = userEvent.setup();
    openPage(LOCKED);
    db.classLists[LOCKED] = [
      {
        id: 'entry-1',
        email: 'ali@std.medipol.edu.tr',
        fullName: 'Ali Yılmaz',
        registered: true,
        profileStatus: 'complete',
        addedAt: '2026-11-20T09:00:00Z',
      },
      {
        id: 'entry-2',
        email: 'ayse@std.medipol.edu.tr',
        fullName: null,
        registered: false,
        profileStatus: 'none',
        addedAt: '2026-11-20T09:00:00Z',
      },
    ];
    const table = await screen.findByRole('table', { name: 'Students on the class list' });
    expect(within(table).getByText('Ali Yılmaz')).toBeInTheDocument();
    expect(within(table).getByText('Complete')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Remove ali@std.medipol.edu.tr' }));
    expect(screen.getByText('Remove ali@std.medipol.edu.tr?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(db.classLists[LOCKED]).toHaveLength(2);

    await user.click(within(table).getByRole('button', { name: 'Remove ali@std.medipol.edu.tr' }));
    await user.click(screen.getByRole('button', { name: 'Remove student' }));
    expect(
      await screen.findByText('ali@std.medipol.edu.tr was removed from the class list.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(within(table).queryByText('Ali Yılmaz')).not.toBeInTheDocument());
    expect(db.classLists[LOCKED].map((e) => e.email)).toEqual(['ayse@std.medipol.edu.tr']);
  });

  it('is read-only once teams are published (2b)', async () => {
    openPage(LOCKED);
    db.projectDetails[LOCKED].state = 'published';
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    expect(
      screen.getByText(
        'Teams are published. From now on they can only be changed in Modify teams.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View teams' })).toBeInTheDocument();
    expect(
      screen.getByText('Teams are published, so students can no longer be added or removed.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Add students')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit settings' })).not.toBeInTheDocument();
  });

  it('shows the not-found page for a project that is not mine', async () => {
    renderApp('/instructor/projects/00000000-0000-4000-8000-000000000999', {
      role: 'instructor',
    });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
