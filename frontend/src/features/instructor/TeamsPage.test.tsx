import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { buildConfiguration } from '../../mocks/teams';
import { renderApp } from '../../test/utils';
import { generationPolling } from './generation';
import { hasSkillCounts, noHoursMinimum, rowTone, shortNames, skillsStatus } from './teams';

// 902 is locked, 60 students, teams of 4 – 5, two required skills, two roles, 3 shared hours.
const LOCKED = '00000000-0000-4000-8000-000000000902';
const OPEN = '00000000-0000-4000-8000-000000000901';

const defaultInterval = generationPolling.intervalMs;
beforeEach(() => {
  generationPolling.intervalMs = 10;
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  generationPolling.intervalMs = defaultInterval;
  vi.useRealTimers();
});

const member = (n: number, extra: Partial<Schemas['TeamMember']> = {}): Schemas['TeamMember'] => ({
  entryId: `entry-${n}`,
  studentId: `student-${n}`,
  fullName: ['Aya Kaya', 'Omar Demir', 'Nour Şahin', 'Malek Aydın', 'Ines Arslan', 'Hedi Doğan'][n],
  email: `s${n}@std.medipol.edu.tr`,
  profileIncomplete: false,
  ...extra,
});

function evaluation(
  skills: Schemas['SkillStatus'][],
  roles: Schemas['CriterionStatus'],
  hours: number,
  extra: Partial<Schemas['TeamEvaluation']> = {},
): Schemas['TeamEvaluation'] {
  return {
    size: 3,
    sizeStatus: 'ok',
    skills: skills.map((status, i) => ({
      skillId: `skill-${i}`,
      name: `Skill ${i}`,
      minLevel: 'intermediate',
      membersNeeded: 2,
      membersQualified: status === 'covered' ? 2 : status === 'weak' ? 1 : 0,
      membersWithSkill: status === 'missing' ? 0 : 2,
      status,
    })),
    experience: { status: 'not_applicable', experiencedCount: 0 },
    roles: { status: roles, items: [] },
    sharedHours: { status: hours >= 3 ? 'met' : 'not_met', hours, minimum: 3, slots: [] },
    incompleteEntryIds: [],
    ...extra,
  };
}

/** Two teams: team 1 meets everything, team 2 has a weak skill, unmet roles and 2 h. */
function smallDraft(): Schemas['Configuration'] {
  const teams: Schemas['Team'][] = [
    {
      id: 'team-1',
      number: 1,
      members: [member(0), member(1), member(2)],
      evaluation: evaluation(['covered', 'covered'], 'met', 5),
    },
    {
      id: 'team-2',
      number: 2,
      members: [member(3), member(4, { fullName: null, profileIncomplete: true }), member(5)],
      evaluation: evaluation(['covered', 'weak'], 'not_met', 2, {
        incompleteEntryIds: ['entry-4'],
      }),
    },
  ];
  return {
    configurationId: 'config-1',
    kind: 'draft',
    revision: 1,
    teams,
    summary: {
      requiredSkills: { covered: 3, weak: 1, missing: 0 },
      experience: null,
      preferredRoles: { met: 1, total: 2 },
      sharedHours: { met: 1, total: 2 },
      profileIncompleteCount: 1,
    },
    unplacedEntries: [],
    createdAt: '2026-11-26T07:12:00Z',
  };
}

function openTeams(projectId: string, config?: Schemas['Configuration']) {
  const view = renderApp(`/instructor/projects/${projectId}/teams`, { role: 'instructor' });
  if (config) {
    db.configurations[projectId] = config;
    db.projectDetails[projectId].state = 'drafted';
  }
  return view;
}

describe('Teams, draft (Figma frame 23)', () => {
  it('shows the summary per criterion and one row per team, without a combined score', async () => {
    openTeams(LOCKED, smallDraft());
    const table = await screen.findByRole('table', {
      name: 'Teams and the status of each criterion',
    });
    expect(screen.getByText('Draft to review')).toBeInTheDocument();
    expect(screen.getByText("Draft · students can't see it yet")).toBeInTheDocument();
    expect(screen.getByText('2 teams of 3')).toBeInTheDocument();
    expect(screen.getByText('26 Nov 2026, 10:12')).toBeInTheDocument();

    const tiles = screen.getByRole('list', { name: 'Teams meeting each criterion' });
    expect(within(tiles).getByText('3 Covered / 1 Weak / 0 Missing')).toBeInTheDocument();
    expect(within(tiles).getAllByText('1 of 2 met')).toHaveLength(2);
    // experience is not required here: no tile and no column (REQ-46 b)
    expect(within(tiles).queryByText('Experience')).not.toBeInTheDocument();
    expect(
      within(table).queryByRole('columnheader', { name: 'Experience' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Aya, Omar, Nour');
    expect(within(rows[0]).getByText('Covered')).toBeInTheDocument();
    // roles: the status in the pill; shared hours: the hours in the pill, the status for screen readers
    expect(within(rows[0]).getByText('Met')).toBeInTheDocument();
    expect(within(rows[0]).getByText('5 h')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Met, minimum 3 h')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Weak')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not met')).toBeInTheDocument();
    expect(within(rows[1]).getByText('2 h')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not met, minimum 3 h')).toBeInTheDocument();
    expect(rows[1]).toHaveAttribute('data-tone', 'negative');
    // a student without a profile is placed and marked (REQ-45)
    expect(rows[1]).toHaveTextContent('s4: profile incomplete');
    expect(rows[1].textContent).not.toContain('⚠');
    expect(
      screen.getByText(
        '1 student saved no profile before the lock. They are placed in a team and marked "profile incomplete".',
      ),
    ).toBeInTheDocument();

    // Each team opens its Team details (frame 26).
    expect(within(rows[0]).getByRole('link', { name: 'Team 1 details' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams/team-1`,
    );
    expect(screen.getByRole('link', { name: 'Compare alternatives' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams/compare`,
    );
    expect(screen.getByRole('link', { name: 'Edit teams' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams/modify`,
    );
    expect(screen.getByRole('link', { name: 'Regenerate' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}`,
    );
  });

  it('minimum 0 shared hours: "Not set for this project", the hours without a status (Sara, 16 Dec)', async () => {
    const draft = smallDraft();
    for (const team of draft.teams)
      team.evaluation.sharedHours = { ...team.evaluation.sharedHours, status: 'met', minimum: 0 };
    draft.summary.sharedHours = { met: 2, total: 2 };
    openTeams(LOCKED, draft);
    const table = await screen.findByRole('table', {
      name: 'Teams and the status of each criterion',
    });
    const tiles = screen.getByRole('list', { name: 'Teams meeting each criterion' });
    const hoursTile = within(tiles).getByText('Shared hours').closest('li')!;
    expect(hoursTile).toHaveTextContent('Not set for this project');
    expect(within(tiles).queryByText('2 of 2 met')).not.toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    const pill = within(rows[1]).getByText('2 h').closest('.ek-status');
    expect(pill).toHaveAttribute('data-kind', 'neutral');
    expect(within(rows[1]).getByText('no minimum set for this project')).toBeInTheDocument();
    expect(within(rows[1]).queryByText(/minimum 0 h/)).not.toBeInTheDocument();
  });

  it('shows the full name when two members of a team share a first name (Sara, 16 Dec)', async () => {
    const draft = smallDraft();
    draft.teams[0].members = [
      member(0, { fullName: 'Demo Student One' }),
      member(1, { fullName: 'Demo Student Two' }),
      member(2),
    ];
    openTeams(LOCKED, draft);
    const table = await screen.findByRole('table', {
      name: 'Teams and the status of each criterion',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Demo Student One, Demo Student Two, Nour');
    expect(rows[0].textContent).not.toContain('Demo, Demo');
    expect(rows[1]).toHaveTextContent('Malek, s4');
  });

  it('says publishing is blocked when a student was added after generation (REQ-63)', async () => {
    const draft = smallDraft();
    draft.unplacedEntries = [member(5, { entryId: 'late', fullName: 'Kenza Messaoudi' })];
    openTeams(LOCKED, draft);
    expect(await screen.findByText('Publishing is blocked.')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Kenza Messaoudi was added after the draft was generated and isn't in a team\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Place student' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams/modify`,
    );
  });

  it('shows the published teams without Compare or Regenerate', async () => {
    openTeams(LOCKED, smallDraft());
    db.projectDetails[LOCKED].state = 'published';
    expect(await screen.findByText('Published · students can see their team')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Compare alternatives' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Regenerate' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modify teams' })).toBeInTheDocument();
  });

  it('disables Compare, Regenerate, Publish and Edit teams while a run is going (part 3 review)', async () => {
    openTeams(LOCKED, smallDraft());
    db.projectDetails[LOCKED].state = 'generating';
    expect(
      await screen.findByText(
        'Teams are being generated. Compare, Regenerate, Publish and Edit teams come back when the new draft is ready.',
      ),
    ).toBeInTheDocument();
    for (const name of [
      'Compare alternatives',
      'Regenerate',
      'Approve and publish',
      'Edit teams',
    ]) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }

    // The run ends: the actions come back without a reload.
    db.projectDetails[LOCKED].state = 'drafted';
    expect(await screen.findByRole('link', { name: 'Approve and publish' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.queryByText(/Teams are being generated/)).not.toBeInTheDocument();
  });

  it('points to the project page when there are no teams yet (NO_DRAFT)', async () => {
    openTeams(OPEN);
    expect(await screen.findByText('No teams yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the project page' })).toHaveAttribute(
      'href',
      `/instructor/projects/${OPEN}`,
    );
  });

  it('shows the draft right after Generate on the project page, every student placed once', async () => {
    const user = userEvent.setup();
    const { router } = renderApp(`/instructor/projects/${LOCKED}`, { role: 'instructor' });
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.click(screen.getByRole('button', { name: 'Generate teams' }));

    const table = await screen.findByRole('table', {
      name: 'Teams and the status of each criterion',
    });
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`);
    expect(within(table).getAllByRole('row')).toHaveLength(13); // header + 12 teams of 5
    const config = db.configurations[LOCKED];
    const entries = config.teams.flatMap((t) => t.members.map((m) => m.entryId));
    expect(new Set(entries).size).toBe(60);
  });

  it('lists a student added to the class list after generation as unplaced', async () => {
    const user = userEvent.setup();
    renderApp(`/instructor/projects/${LOCKED}`, { role: 'instructor' });
    db.configurations[LOCKED] = buildConfiguration(LOCKED);
    db.projectDetails[LOCKED].state = 'drafted';
    await screen.findByRole('heading', { name: 'Databases Group Assignment', level: 1 });
    await user.type(screen.getByLabelText('Add students'), 'kenza@std.medipol.edu.tr');
    await user.click(screen.getByRole('button', { name: 'Add students' }));
    await screen.findByText('1 student added.');
    expect(db.configurations[LOCKED].unplacedEntries.map((m) => m.email)).toEqual([
      'kenza@std.medipol.edu.tr',
    ]);
  });
});

describe('teams helpers', () => {
  it('names: first name, full name for a shared first name, address without an account', () => {
    expect(
      shortNames([
        member(0, { fullName: 'Demo Student' }),
        member(1, { fullName: 'demo Other' }),
        member(2),
        member(3, { fullName: null }),
      ]),
    ).toEqual(['Demo Student', 'demo Other', 'Nour', 's3']);
  });

  it('shared hours: "no minimum" only when every team has minimum 0', () => {
    const draft = smallDraft();
    expect(noHoursMinimum(draft.teams)).toBe(false);
    for (const team of draft.teams) team.evaluation.sharedHours.minimum = 0;
    expect(noHoursMinimum(draft.teams)).toBe(true);
    expect(noHoursMinimum([])).toBe(false);
  });

  it('reads the worst skill status and the row tone from the server statuses', () => {
    const [ok, weak] = smallDraft().teams;
    expect(skillsStatus(ok)).toBe('covered');
    expect(skillsStatus(weak)).toBe('weak');
    expect(rowTone(ok)).toBeNull();
    expect(rowTone(weak)).toBe('negative');
    expect(hasSkillCounts({ covered: 3, weak: 1, missing: 0 })).toBe(true);
    expect(hasSkillCounts({ covered: 0, weak: 0, missing: 0 })).toBe(false);
    expect(skillsStatus({ ...ok, evaluation: { ...ok.evaluation, skills: [] } })).toBeNull();
  });
});
