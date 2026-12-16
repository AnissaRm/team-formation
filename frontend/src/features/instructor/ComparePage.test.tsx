import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { buildConfiguration } from '../../mocks/teams';
import { renderApp } from '../../test/utils';
import { comparisonRows, metDelta, type Summary } from './compare';
import { generationPolling } from './generation';

// Compare alternatives (Figma frame 25; SRS 3.2, REQ-51 – 54). 902: 60 students, teams of 4 – 5.
const LOCKED = '00000000-0000-4000-8000-000000000902';
const url = (path: string) => `*/api/v1${path}`;

const defaultInterval = generationPolling.intervalMs;
beforeEach(() => {
  generationPolling.intervalMs = 10;
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  generationPolling.intervalMs = defaultInterval;
  vi.useRealTimers();
});

function openCompare({ draft = true } = {}) {
  const view = renderApp(`/instructor/projects/${LOCKED}/teams/compare`, { role: 'instructor' });
  if (draft) {
    db.configurations[LOCKED] = buildConfiguration(LOCKED);
    db.projectDetails[LOCKED].state = 'drafted';
  }
  return view;
}

const entryIds = (teams: { members: { entryId: string }[] }[]) =>
  teams.flatMap((t) => t.members.map((m) => m.entryId)).sort();

async function generateOptions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Generate two new options' }));
  return screen.findByRole('columnheader', { name: 'Option B' }, { timeout: 3000 });
}

describe('Compare alternatives (Figma frame 25)', () => {
  it('generates two options with every student placed and shows them criterion by criterion (REQ-51, 52)', async () => {
    const user = userEvent.setup();
    openCompare();
    expect(
      await screen.findByText(
        'No options yet. Generate two new options to compare them with the current draft.',
      ),
    ).toBeInTheDocument();
    const draftId = db.configurations[LOCKED].configurationId;

    await user.click(screen.getByRole('button', { name: 'Generate two new options' }));
    expect(
      await screen.findByText('Generating two options… The current draft stays as it is.'),
    ).toBeInTheDocument();
    await screen.findByRole('columnheader', { name: 'Option B' }, { timeout: 3000 });

    const table = screen.getByRole('table', {
      name: 'Current draft and options, criterion by criterion',
    });
    expect(within(table).getByRole('columnheader', { name: 'Current draft' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Option A' })).toBeInTheDocument();
    const skills = within(table).getByRole('row', { name: /Required skills/ });
    expect(within(skills).getAllByText(/\d+ Covered \/ \d+ Weak \/ \d+ Missing/)).toHaveLength(3);
    const hours = within(table).getByRole('row', { name: /Shared hours/ });
    expect(within(hours).getAllByText(/^\d+ of 12 met$/)).toHaveLength(3);
    expect(within(hours).getAllByText(/no change|[+−]\d+ teams?/)).toHaveLength(2);
    // one row per criterion, no combined score row
    expect(within(table).getAllByRole('row')).toHaveLength(5); // header, 3 criteria (no experience), actions

    // the draft is untouched; each option places every student of the draft exactly once
    const draft = db.configurations[LOCKED];
    expect(draft.configurationId).toBe(draftId);
    for (const option of db.alternatives[LOCKED]) {
      expect(entryIds(option.teams)).toEqual(entryIds(draft.teams));
    }
  });

  it('stacks the options on a phone so they compare without scrolling sideways (review on #62)', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('max-width'),
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    );
    openCompare();
    await user.click(await screen.findByRole('button', { name: 'Generate two new options' }));
    const optionB = await screen.findByRole('region', { name: 'Option B' }, { timeout: 3000 });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Current draft' })).toBeInTheDocument();
    expect(within(optionB).getByText('Shared hours')).toBeInTheDocument();
    expect(within(optionB).getAllByText(/^\d+ of 12 met$/)).toHaveLength(2); // roles, hours
    expect(within(optionB).getByRole('button', { name: 'Use Option B' })).toBeInTheDocument();
    vi.mocked(window.matchMedia).mockRestore();
  });

  it('opens the teams of one option (step 6)', async () => {
    const user = userEvent.setup();
    openCompare();
    await generateOptions(user);
    await user.click(screen.getByRole('button', { name: 'View teams of Option A' }));
    const teams = await screen.findByRole('table', { name: 'Teams of Option A' });
    expect(within(teams).getAllByRole('row')).toHaveLength(13); // header + 12 teams
  });

  it('replaces the draft only after confirmation (REQ-53)', async () => {
    const user = userEvent.setup();
    const { router } = openCompare();
    await generateOptions(user);
    const revision = db.configurations[LOCKED].revision;
    const chosen = db.alternatives[LOCKED][0].configurationId;

    await user.click(screen.getByRole('button', { name: 'Use Option A' }));
    expect(screen.getByText('Use Option A as the draft?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Use Option A as the draft?')).not.toBeInTheDocument();
    expect(db.configurations[LOCKED].configurationId).not.toBe(chosen);

    await user.click(screen.getByRole('button', { name: 'Use Option A' }));
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(
      await screen.findByText('Option A is now the draft. The earlier draft was replaced.'),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`);
    expect(db.configurations[LOCKED].configurationId).toBe(chosen);
    expect(db.configurations[LOCKED].kind).toBe('draft');
    expect(db.configurations[LOCKED].revision).toBe(revision + 1); // D34
  });

  it('keeps the draft and says so when no different option is found (REQ-54)', async () => {
    const user = userEvent.setup();
    openCompare();
    const draft = db.configurations[LOCKED];
    draft.teams = draft.teams.slice(0, 1); // one team: nothing else to try
    await user.click(await screen.findByRole('button', { name: 'Generate two new options' }));
    expect(
      await screen.findByText(
        'No different alternative was found. The current draft is unchanged.',
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    expect(db.configurations[LOCKED]).toBe(draft);
    expect(db.projectDetails[LOCKED].state).toBe('drafted');
  });

  it('keeps "Generate two new options" disabled until the options have loaded (part 3 review)', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(url('/projects/:projectId/alternatives'), async () => {
        await gate; // then the mock's own handler answers
      }),
    );
    openCompare();
    const generate = await screen.findByRole('button', { name: 'Generate two new options' });
    expect(generate).toBeDisabled();
    release();
    await waitFor(() => expect(generate).toBeEnabled());
  });

  it('is not available once the teams are published (2b)', async () => {
    openCompare();
    db.projectDetails[LOCKED].state = 'published';
    expect(
      await screen.findByText(/The teams are published, so alternatives are no longer available/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Generate two new options' }),
    ).not.toBeInTheDocument();
  });

  it('discards options made from a draft that changed during the run (STALE_REVISION)', async () => {
    const user = userEvent.setup();
    openCompare();
    await user.click(await screen.findByRole('button', { name: 'Generate two new options' }));
    await screen.findByText('Generating two options… The current draft stays as it is.');
    db.configurations[LOCKED].revision += 1; // a Modify teams save in another tab
    expect(
      await screen.findByText('The new options were not kept', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Option A' })).not.toBeInTheDocument();
    expect(db.alternatives[LOCKED] ?? []).toHaveLength(0);
    expect(db.projectDetails[LOCKED].state).toBe('drafted');
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByText('The new options were not kept')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Generate two new options' })).toBeEnabled(),
    );
  });

  it('shows the published state when the teams are published during the run (PROJECT_PUBLISHED)', async () => {
    const user = userEvent.setup();
    openCompare();
    await user.click(await screen.findByRole('button', { name: 'Generate two new options' }));
    await screen.findByText('Generating two options… The current draft stays as it is.');
    db.projectDetails[LOCKED].state = 'published'; // published in another tab
    expect(
      await screen.findByText(
        /The teams are published, so alternatives are no longer available/,
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('No new options')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Generate two new options' }),
    ).not.toBeInTheDocument();
  });

  it('reloads and keeps the draft when the chosen option no longer exists', async () => {
    const user = userEvent.setup();
    openCompare();
    await generateOptions(user);
    await user.click(screen.getByRole('button', { name: 'Use Option A' }));
    // Teams generated again in another tab: a new draft, its options gone.
    const regenerated = buildConfiguration(LOCKED);
    db.configurations[LOCKED] = regenerated;
    delete db.alternatives[LOCKED];
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(await screen.findByText('These options are out of date')).toBeInTheDocument();
    expect(screen.queryByText('Use Option A as the draft?')).not.toBeInTheDocument();
    expect(
      await screen.findByText(
        'No options yet. Generate two new options to compare them with the current draft.',
      ),
    ).toBeInTheDocument();
    expect(db.configurations[LOCKED]).toBe(regenerated);
  });

  it('shows the published state when the teams were published before the confirmation (2b)', async () => {
    const user = userEvent.setup();
    openCompare();
    await generateOptions(user);
    const draft = db.configurations[LOCKED];
    await user.click(screen.getByRole('button', { name: 'Use Option B' }));
    db.projectDetails[LOCKED].state = 'published';
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(
      await screen.findByText(/The teams are published, so alternatives are no longer available/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace the draft' })).not.toBeInTheDocument();
    expect(db.configurations[LOCKED]).toBe(draft);
  });

  it('reloads into the run in progress when a run started elsewhere (select: GENERATION_RUNNING)', async () => {
    const user = userEvent.setup();
    openCompare();
    await generateOptions(user);
    const draft = db.configurations[LOCKED];
    server.use(
      http.post(
        url('/projects/:projectId/alternatives/:configId/select'),
        () =>
          new Response(JSON.stringify({ error: { code: 'GENERATION_RUNNING' } }), {
            status: 409,
          }),
        { once: true },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Use Option A' }));
    db.projectDetails[LOCKED].state = 'generating'; // a run started in another tab
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(
      await screen.findByText('Team generation is already running. Wait for it to finish.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Generating two options… The current draft stays as it is.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('These options are out of date')).not.toBeInTheDocument();
    expect(db.configurations[LOCKED]).toBe(draft);
  });

  it('keeps the confirmation to try again when saving fails (10a)', async () => {
    const user = userEvent.setup();
    openCompare();
    await generateOptions(user);
    const draft = db.configurations[LOCKED];
    server.use(
      http.post(
        url('/projects/:projectId/alternatives/:configId/select'),
        () => new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR' } }), { status: 500 }),
        { once: true },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Use Option A' }));
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(
      await screen.findByText('Something went wrong on our side. Try again in a moment.'),
    ).toBeInTheDocument();
    expect(db.configurations[LOCKED]).toBe(draft);
    await user.click(screen.getByRole('button', { name: 'Replace the draft' }));
    expect(
      await screen.findByText('Option A is now the draft. The earlier draft was replaced.'),
    ).toBeInTheDocument();
  });

  it('asks to generate teams first when there is no draft (2a)', async () => {
    openCompare({ draft: false });
    expect(
      await screen.findByText(
        'There is no draft to compare yet. Generate teams on the project page first.',
      ),
    ).toBeInTheDocument();
  });
});

describe('compare helpers', () => {
  const summary = (hours: number, roles: number | null): Summary => ({
    requiredSkills: { covered: 3, weak: 1, missing: 0 },
    experience: null,
    preferredRoles: roles === null ? null : { met: roles, total: 4 },
    sharedHours: { met: hours, total: 4 },
    profileIncompleteCount: 0,
  });
  it('shows the rows the project uses and the change in teams per criterion', () => {
    expect(comparisonRows(summary(2, 3))).toEqual([
      'requiredSkills',
      'preferredRoles',
      'sharedHours',
    ]);
    expect(comparisonRows(summary(2, null))).toEqual(['requiredSkills', 'sharedHours']);
    expect(metDelta('sharedHours', summary(4, 3), summary(2, 3))).toBe(2);
    expect(metDelta('preferredRoles', summary(4, 1), summary(2, 3))).toBe(-2);
    expect(metDelta('requiredSkills', summary(4, 1), summary(2, 3))).toBeNull();
  });
});
