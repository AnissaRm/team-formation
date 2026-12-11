import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { explain } from '../../mocks/teams';
import { renderApp } from '../../test/utils';
import { statusCounts } from './teamDetails';

// Team details (Figma frame 26; REQ-55 – 57). 902 is the seeded locked project.
const LOCKED = '00000000-0000-4000-8000-000000000902';
const url = (path: string) => `*/api/v1${path}`;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

const member = (n: number, email: string, extra: Partial<Schemas['TeamMember']> = {}) => ({
  entryId: `entry-${n}`,
  studentId: null,
  fullName: null,
  email,
  profileIncomplete: false,
  ...extra,
});

/** Frame 26's Team 2: Python weak, experience met, Team Leader not met, 2 h of 3. */
function evaluation(allMet = false): Schemas['TeamEvaluation'] {
  return {
    size: 2,
    sizeStatus: 'ok',
    skills: [
      {
        skillId: 'skill-python',
        name: 'Python',
        minLevel: 'intermediate',
        membersNeeded: 2,
        membersQualified: allMet ? 2 : 0,
        membersWithSkill: allMet ? 2 : 1,
        status: allMet ? 'covered' : 'weak',
      },
    ],
    experience: { status: 'met', experiencedCount: 1 },
    roles: {
      status: allMet ? 'met' : 'not_met',
      items: [
        {
          roleId: 'role-lead',
          name: 'Team Leader',
          membersNeeded: 1,
          membersWithRole: allMet ? 1 : 0,
          met: allMet,
        },
      ],
    },
    sharedHours: {
      status: allMet ? 'met' : 'not_met',
      hours: allMet ? 4 : 2,
      minimum: 3,
      slots: [],
    },
    incompleteEntryIds: allMet ? [] : ['entry-2'],
  };
}

function draft(allMet = false): Schemas['Configuration'] {
  const team = (number: number, members: Schemas['TeamMember'][]): Schemas['Team'] => ({
    id: `team-${number}`,
    number,
    members,
    evaluation: evaluation(allMet),
  });
  return {
    configurationId: 'config-1',
    kind: 'draft',
    revision: 3,
    teams: [
      team(1, [member(0, 'demo.student3@std.medipol.edu.tr')]),
      team(2, [
        member(1, 'demo.student2@std.medipol.edu.tr'),
        member(2, 'new.student@std.medipol.edu.tr', { profileIncomplete: true }),
      ]),
      team(3, [member(3, 'demo.student4@std.medipol.edu.tr')]),
    ],
    summary: {
      requiredSkills: { covered: 0, weak: 3, missing: 0 },
      experience: { met: 3, total: 3 },
      preferredRoles: { met: 0, total: 3 },
      sharedHours: { met: 0, total: 3 },
      profileIncompleteCount: 1,
    },
    unplacedEntries: [],
    createdAt: '2026-11-26T07:12:00Z',
  };
}

function openDetails(teamId = 'team-2', config: Schemas['Configuration'] = draft()) {
  const view = renderApp(`/instructor/projects/${LOCKED}/teams/${teamId}`, { role: 'instructor' });
  db.configurations[LOCKED] = config;
  db.projectDetails[LOCKED].state = 'drafted';
  return view;
}

const SUMMARY = '1 criterion met · 1 weak · 2 not met';
const PARTIAL = "Some data couldn't be loaded, so this analysis is incomplete.";

describe('Team details (Figma frame 26)', () => {
  it('shows each criterion on its own with the reason, the members at the lock, and no score (REQ-55 – 57)', async () => {
    openDetails();
    expect(await screen.findByRole('heading', { name: 'Team 2', level: 2 })).toBeInTheDocument();
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();

    const criteria = screen.getByRole('region', { name: 'Criteria' });
    expect(within(criteria).getByText('Required skill · Python')).toBeInTheDocument();
    expect(within(criteria).getByText('Weak')).toBeInTheDocument();
    expect(
      within(criteria).getByText(
        'Python needs 2 people at Intermediate. 1 lists it, but none qualify.',
      ),
    ).toBeInTheDocument();
    expect(
      within(criteria).getByText('1 member has previous project experience.'),
    ).toBeInTheDocument();
    expect(within(criteria).getByText('Preferred role · Team Leader')).toBeInTheDocument();
    expect(
      within(criteria).getByText('Team Leader needs 1 member. No member prefers this role.'),
    ).toBeInTheDocument();
    // Shared hours next to the minimum (REQ-56).
    expect(
      within(criteria).getByText('The team shares 2 hours per week; the project minimum is 3.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/score|%/i)).not.toBeInTheDocument();

    const members = screen.getByRole('region', { name: 'Members' });
    expect(within(members).getByText('Profiles saved at the lock')).toBeInTheDocument();
    expect(within(members).getByText('Demo Student 2')).toBeInTheDocument();
    expect(within(members).getByText('Incomplete')).toBeInTheDocument();
    expect(within(members).getByText('No profile saved before the lock')).toBeInTheDocument();
    // No account yet: the placeholder name, and a plain avatar without initials from it.
    const noName = within(members).getByText('Name not available').closest('li')!;
    expect(noName.querySelector('.mantine-Avatar-root')).toHaveTextContent(/^$/);
    expect(within(members).getByText('DS')).toBeInTheDocument();
    expect(screen.queryByText(PARTIAL)).not.toBeInTheDocument();
  });

  it('says the analysis is incomplete when a skill or role is no longer named (4a)', async () => {
    const config = draft();
    openDetails('team-2', config);
    server.use(
      http.get(url('/projects/:projectId/teams/:teamId/explanation'), () => {
        const answer = explain(config.teams[1]!);
        answer.items.push({
          key: 'explanation.role.not_met',
          params: { roleId: 'role-removed', membersNeeded: 1, membersWithRole: 0 },
        });
        return HttpResponse.json(answer);
      }),
    );
    expect(await screen.findByText(PARTIAL)).toBeInTheDocument();
    const criteria = screen.getByRole('region', { name: 'Criteria' });
    expect(
      within(criteria).getByText('Preferred role · Role no longer in the list'),
    ).toBeInTheDocument();
    // The named criteria are still shown.
    expect(within(criteria).getByText('Required skill · Python')).toBeInTheDocument();
  });

  it('steps to the previous and next team and opens Edit teams', async () => {
    const user = userEvent.setup();
    const { router } = openDetails();
    await screen.findByText(SUMMARY);
    expect(screen.getByRole('link', { name: 'Edit teams' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams/modify`,
    );
    await user.click(screen.getByRole('link', { name: 'Next team' }));
    expect(await screen.findByRole('heading', { name: 'Team 3', level: 2 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams/team-3`);
    expect(screen.getByRole('button', { name: 'Next team' })).toBeDisabled();
    await user.click(screen.getByRole('link', { name: 'Previous team' }));
    expect(await screen.findByRole('heading', { name: 'Team 2', level: 2 })).toBeInTheDocument();
  });

  it('shows no summary while loading, a skeleton in the page layout instead (part 3 review)', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(url('/projects/:projectId/teams/:teamId/explanation'), async () => {
        await gate; // then the mock's own handler answers
      }),
    );
    openDetails();
    expect(await screen.findByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    expect(screen.queryByText(/criterion met|criteria met/)).not.toBeInTheDocument();
    release();
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
  });

  it('shows no summary when the explanation cannot be loaded, and tries again (part 3 review)', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(url('/projects/:projectId/teams/:teamId/explanation'), () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    openDetails();
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
    expect(screen.queryByText(/criterion met|criteria met/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Criteria' })).not.toBeInTheDocument();
    server.resetHandlers();
    await user.click(retry);
    expect(await screen.findByText(SUMMARY)).toBeInTheDocument();
  });

  it('says so when the team meets every checked requirement (11b)', async () => {
    openDetails('team-2', draft(true));
    expect(
      await screen.findByText('This team satisfies the checked requirements.'),
    ).toBeInTheDocument();
    expect(screen.getByText('4 criteria met')).toBeInTheDocument();
  });

  it('shows the not-found page for a team that is not in the draft', async () => {
    openDetails('team-9');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('counts the statuses of the lines, never a combined score', () => {
    expect(
      statusCounts([
        { id: '1', label: '', text: '', status: 'covered' },
        { id: '2', label: '', text: '', status: 'weak' },
        { id: '3', label: '', text: '', status: 'notMet' },
        { id: '4', label: '', text: '', status: 'missing' },
        { id: '5', label: '', text: '' },
      ]),
    ).toEqual({ met: 1, weak: 1, notMet: 2 });
  });
});
