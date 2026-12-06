import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { warningsByTeam } from './publish';

// Approve & Publish Teams (SRS 3.2, REQ-63 – 66, design Figure 4.9).
// 902 is locked, teams of 4 – 5, minimum 3 shared hours.
const LOCKED = '00000000-0000-4000-8000-000000000902';
const url = (path: string) => `*/api/v1${path}`;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

const member = (n: number, extra: Partial<Schemas['TeamMember']> = {}): Schemas['TeamMember'] => ({
  entryId: `entry-${n}`,
  studentId: `student-${n}`,
  fullName: ['Aya Kaya', 'Omar Demir', 'Nour Şahin', 'Malek Aydın'][n] ?? `Student ${n}`,
  email: `s${n}@std.medipol.edu.tr`,
  profileIncomplete: false,
  ...extra,
});

function evaluation(
  skill: Schemas['SkillStatus'],
  roleMet: boolean,
  hours: number,
): Schemas['TeamEvaluation'] {
  return {
    size: 2,
    sizeStatus: 'ok',
    skills: [
      {
        skillId: 'skill-python',
        name: 'Python',
        minLevel: 'intermediate',
        membersNeeded: 1,
        membersQualified: skill === 'covered' ? 1 : 0,
        membersWithSkill: skill === 'missing' ? 0 : 1,
        status: skill,
      },
    ],
    experience: { status: 'not_applicable', experiencedCount: 0 },
    roles: {
      status: roleMet ? 'met' : 'not_met',
      items: [
        {
          roleId: 'role-lead',
          name: 'Team Leader',
          membersNeeded: 1,
          membersWithRole: roleMet ? 1 : 0,
          met: roleMet,
        },
      ],
    },
    sharedHours: { status: hours >= 3 ? 'met' : 'not_met', hours, minimum: 3, slots: [] },
    incompleteEntryIds: [],
  };
}

/** Team 1 meets everything; team 2 (when weak) has Python below the level, no leader, 2 h. */
function draft(team2Weak = true): Schemas['Configuration'] {
  return {
    configurationId: 'config-1',
    kind: 'draft',
    revision: 4,
    teams: [
      {
        id: 'team-1',
        number: 1,
        members: [member(0), member(1)],
        evaluation: evaluation('covered', true, 5),
      },
      {
        id: 'team-2',
        number: 2,
        members: [member(2), member(3)],
        evaluation: team2Weak ? evaluation('weak', false, 2) : evaluation('covered', true, 4),
      },
    ],
    summary: {
      requiredSkills: { covered: team2Weak ? 1 : 2, weak: team2Weak ? 1 : 0, missing: 0 },
      experience: null,
      preferredRoles: { met: team2Weak ? 1 : 2, total: 2 },
      sharedHours: { met: team2Weak ? 1 : 2, total: 2 },
      profileIncompleteCount: 0,
    },
    unplacedEntries: [],
    createdAt: '2026-11-26T07:12:00Z',
  };
}

function openPublish(config?: Schemas['Configuration'], path = '/teams/publish') {
  const view = renderApp(`/instructor/projects/${LOCKED}${path}`, { role: 'instructor' });
  if (config) {
    db.configurations[LOCKED] = config;
    db.projectDetails[LOCKED].state = 'drafted';
    db.projectDetails[LOCKED].counts.students = 4;
  }
  return view;
}

const publishButton = () => screen.getByRole('button', { name: 'Publish teams' });

/** Publish teams, then Publish in the confirmation dialog (publishing can't be undone). */
async function publishAndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(publishButton());
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
}

describe('Approve & Publish (design Figure 4.9)', () => {
  it('opens from the draft, needs the warnings acknowledged, publishes once and notifies every student', async () => {
    const user = userEvent.setup();
    const { router } = openPublish(draft(), '/teams');
    await user.click(await screen.findByRole('link', { name: 'Approve and publish' }));
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams/publish`);

    // Final check: three rows, all passed (REQ-63)
    const check = await screen.findByRole('region', { name: 'Final check' });
    expect(within(check).getByText('Every student is in exactly one team')).toBeInTheDocument();
    expect(within(check).getByText('4 of 4 students placed in 2 teams')).toBeInTheDocument();
    expect(within(check).getByText('All teams have 2 members')).toBeInTheDocument();
    expect(within(check).getAllByText('Passed')).toHaveLength(3);

    // Warnings per team, with statuses and no combined score (REQ-64)
    const warnings = screen.getByRole('region', { name: 'Warnings' });
    expect(within(warnings).getByText('1 team')).toBeInTheDocument();
    expect(within(warnings).getByText('Team 2')).toBeInTheDocument();
    expect(
      within(warnings).getByText('Python below the level · no Team Leader · 2 h of 3 shared'),
    ).toBeInTheDocument();
    expect(within(warnings).getByText('Weak')).toBeInTheDocument();
    expect(within(warnings).getByText('Not met')).toBeInTheDocument();
    expect(within(warnings).queryByText('Team 1')).not.toBeInTheDocument();

    expect(
      screen.getByText(
        'All 2 teams are published at once, and every student gets an in-app notification.',
      ),
    ).toBeInTheDocument();

    // 4a: publish anyway only after ticking the box
    expect(publishButton()).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', {
        name: "I've reviewed the 3 warnings and want to publish anyway.",
      }),
    );
    expect(publishButton()).toBeEnabled();

    // a confirmation first: Cancel publishes nothing
    await user.click(publishButton());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Publish 2 teams?')).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Every student is notified and sees their team. This can't be undone.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.projectDetails[LOCKED].state).toBe('drafted');

    await publishAndConfirm(user);

    expect(
      await screen.findByText(
        'Teams are published. Every student on the class list got a notification and can now see their team.',
      ),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`);
    expect(await screen.findByText('Published · students can see their team')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Approve and publish' })).not.toBeInTheDocument();

    // REQ-65: published once, one "teams published" message per student, with the team number
    expect(db.projectDetails[LOCKED].state).toBe('published');
    const sent = db.notifications.filter(
      (n) => n.type === 'teams_published' && n.projectId === LOCKED,
    );
    expect(sent.map((n) => [db.notificationRecipients[n.id], n.payload.teamNumber])).toEqual([
      ['s0@std.medipol.edu.tr', 1],
      ['s1@std.medipol.edu.tr', 1],
      ['s2@std.medipol.edu.tr', 2],
      ['s3@std.medipol.edu.tr', 2],
    ]);
  });

  it('publishes without a checkbox when there are no warnings', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/publish'))
        bodies.push(await request.clone().json());
    });
    openPublish(draft(false));
    expect(
      await screen.findByText('No warnings. Every team meets every criterion.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await publishAndConfirm(user);
    await screen.findByText(/Teams are published\./);
    expect(bodies).toEqual([{ baseRevision: 4, acknowledgeWarnings: false }]);
    server.events.removeAllListeners();
  });

  it('blocks publication and names the student who is in no team (REQ-63, 3a)', async () => {
    const config = draft();
    config.unplacedEntries = [member(7, { entryId: 'late', fullName: 'Kenza Messaoudi' })];
    openPublish(config);
    expect(await screen.findByText('Publishing is blocked')).toBeInTheDocument();
    const check = screen.getByRole('region', { name: 'Final check' });
    expect(within(check).getByText('Not in a team: Kenza Messaoudi')).toBeInTheDocument();
    expect(within(check).getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Generate again' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}`,
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(publishButton()).toBeDisabled();
  });

  it('names a team member who is not on the class list (REQ-63)', async () => {
    const config = draft(false);
    server.use(
      http.get(url('/projects/:projectId/publication-check'), () =>
        HttpResponse.json({
          revision: 4,
          canPublish: false,
          blocking: [
            {
              kind: 'not_on_class_list',
              entryId: 'x',
              email: 'gone@std.medipol.edu.tr',
              fullName: null,
            },
          ],
          warnings: [],
          teams: config.teams,
          summary: config.summary,
        }),
      ),
    );
    openPublish(config);
    expect(
      await screen.findByText('Not on the class list: gone@std.medipol.edu.tr'),
    ).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();
  });

  it('stops a stale confirmation, reloads the check and publishes after a new review (6c)', async () => {
    const user = userEvent.setup();
    openPublish(draft());
    const box = await screen.findByRole('checkbox');
    // someone else changes the draft after the page loaded (revision 4 -> 5)
    db.configurations[LOCKED].revision = 5;
    await user.click(box);
    await publishAndConfirm(user);

    expect(
      await screen.findByText(
        'The teams changed after you opened this page. The latest version has been loaded; review it and try again.',
      ),
    ).toBeInTheDocument();
    expect(db.projectDetails[LOCKED].state).toBe('drafted');
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked());

    await user.click(screen.getByRole('checkbox'));
    await publishAndConfirm(user);
    await screen.findByText(/Teams are published\./);
    expect(db.projectDetails[LOCKED].state).toBe('published');
  });

  it('says the teams are published but students were not notified when notifying fails (D32, 8a)', async () => {
    const user = userEvent.setup();
    const { router } = openPublish(draft(false));
    db.failNotifications = true;
    const before = db.notifications.length;
    await screen.findByRole('button', { name: 'Publish teams' });
    await publishAndConfirm(user);
    expect(
      await screen.findByText('Teams are published, but students were not notified.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Every student on the class list got a notification/)).toBeNull();
    expect(router.state.location.pathname).toBe(`/instructor/projects/${LOCKED}/teams`);
    expect(db.projectDetails[LOCKED].state).toBe('published'); // saved either way
    expect(db.notifications).toHaveLength(before);
  });

  it('keeps the draft unpublished and says so when publishing fails (6b)', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(url('/projects/:projectId/publish'), () =>
        HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
      ),
    );
    openPublish(draft(false));
    await screen.findByRole('button', { name: 'Publish teams' });
    await publishAndConfirm(user);
    expect(await screen.findByText('Teams were not published')).toBeInTheDocument();
    expect(db.projectDetails[LOCKED].state).toBe('drafted');
    expect(publishButton()).toBeEnabled(); // the instructor can confirm again
  });

  it('says so when there is no draft to publish (2a)', async () => {
    openPublish();
    expect(
      await screen.findByText(
        'There are no teams to publish yet. Generate teams on the project page first.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish teams' })).not.toBeInTheDocument();
  });

  it('shows that the teams are already published instead of asking again (6a)', async () => {
    openPublish(draft());
    db.projectDetails[LOCKED].state = 'published';
    db.projectDetails[LOCKED].publishedAt = '2026-11-27T09:00:00Z';
    expect(await screen.findByText(/The teams were already published on/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View teams' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams`,
    );
    expect(screen.queryByRole('button', { name: 'Publish teams' })).not.toBeInTheDocument();
  });
});

describe('publish helpers', () => {
  it('groups warnings by team in team order, project-wide ones last', () => {
    const w = (
      teamNumber: number | null,
      kind: Schemas['Warning']['kind'],
    ): Schemas['Warning'] => ({
      teamId: teamNumber === null ? null : `team-${teamNumber}`,
      teamNumber,
      kind,
      params: {},
    });
    const groups = warningsByTeam([
      w(4, 'size'),
      w(null, 'shared_hours'),
      w(2, 'experience'),
      w(4, 'shared_hours'),
    ]);
    expect(groups.map((g) => [g.teamNumber, g.warnings.map((x) => x.kind)])).toEqual([
      [2, ['experience']],
      [4, ['size', 'shared_hours']],
      [null, ['shared_hours']],
    ]);
  });
});
