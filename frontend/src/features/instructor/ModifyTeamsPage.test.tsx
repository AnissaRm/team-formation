import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Schemas } from '../../api';
import { db } from '../../mocks/db';
import { server } from '../../mocks/server';
import { renderApp } from '../../test/utils';
import { operationFor } from './modify';

// Modify Teams (SRS 3.2, REQ-58 – 62; design Figure 4.8). 902: teams of 4 – 5.
const LOCKED = '00000000-0000-4000-8000-000000000902';
const url = (path: string) => `*/api/v1${path}`;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  server.events.removeAllListeners();
});

const NAMES = [
  'Aya Kaya',
  'Omar Demir',
  'Nour Şahin',
  'Malek Aydın',
  'Ines Arslan',
  'Hedi Doğan',
  'Rim Haddad',
  'Lina Chine',
  'Selim Brahmi',
  'Asma Toumi',
  'Karim Jaziri',
  'Hana Dridi',
];

const member = (n: number, extra: Partial<Schemas['TeamMember']> = {}): Schemas['TeamMember'] => ({
  entryId: `entry-${n}`,
  studentId: `student-${n}`,
  fullName: NAMES[n] ?? `Student ${n}`,
  email: `s${n}@std.medipol.edu.tr`,
  profileIncomplete: false,
  ...extra,
});

const okEvaluation = (size: number): Schemas['TeamEvaluation'] => ({
  size,
  sizeStatus: 'ok',
  skills: [],
  experience: { status: 'not_applicable', experiencedCount: 0 },
  roles: { status: 'not_applicable', items: [] },
  sharedHours: { status: 'met', hours: 4, minimum: 3, slots: [] },
  incompleteEntryIds: [],
});

/** Three teams of four: Team 1 = students 0–3, Team 2 = 4–7, Team 3 = 8–11. */
function draft(): Schemas['Configuration'] {
  const teams = [0, 1, 2].map((i) => ({
    id: `team-${i + 1}`,
    number: i + 1,
    members: [0, 1, 2, 3].map((j) => member(i * 4 + j)),
    evaluation: okEvaluation(4),
  }));
  return {
    configurationId: 'config-1',
    kind: 'draft',
    revision: 7,
    teams,
    summary: {
      requiredSkills: { covered: 0, weak: 0, missing: 0 },
      experience: null,
      preferredRoles: null,
      sharedHours: { met: 3, total: 3 },
      profileIncompleteCount: 0,
    },
    unplacedEntries: [],
    createdAt: '2026-11-26T07:12:00Z',
  };
}

function openModify(config?: Schemas['Configuration']) {
  const view = renderApp(`/instructor/projects/${LOCKED}/teams/modify`, { role: 'instructor' });
  if (config) {
    db.configurations[LOCKED] = config;
    db.projectDetails[LOCKED].state = 'drafted';
  }
  return view;
}

const team = (n: number) => screen.getByRole('region', { name: `Team ${n}` });
const studentIn = (n: number, name: string) => within(team(n)).getByRole('button', { name });
const membersOf = (teamNumber: number) =>
  db.configurations[LOCKED].teams
    .find((t) => t.number === teamNumber)!
    .members.map((m) => m.fullName);

/** Ticks "I've reviewed the warnings" when the preview has warnings, then saves. */
async function saveChange(user: ReturnType<typeof userEvent.setup>) {
  const box = screen.queryByRole('checkbox');
  if (box) await user.click(box);
  await user.click(screen.getByRole('button', { name: 'Save change' }));
}

describe('Modify Teams (design Figure 4.8)', () => {
  it('previews a move without saving, then saves it once with the reviewed revision (REQ-58 – 60)', async () => {
    const user = userEvent.setup();
    const keys: (string | null)[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/teams/changes'))
        keys.push(request.headers.get('Idempotency-Key'));
    });
    openModify(draft());
    expect(await screen.findByRole('heading', { name: 'Edit teams' })).toBeInTheDocument();
    await screen.findByRole('region', { name: 'Team 1' });
    expect(screen.getByRole('link', { name: 'Exit without saving' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams`,
    );

    await user.click(studentIn(1, 'Aya Kaya'));
    expect(studentIn(1, 'Aya Kaya')).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(team(2)).getByRole('button', { name: 'Move Aya Kaya to Team 2' }));

    const preview = await screen.findByRole('region', { name: 'If you move Aya Kaya to Team 2' });
    expect(within(preview).getByText('Preview, not saved')).toBeInTheDocument();
    const before = within(preview).getByRole('region', { name: 'Team 1 after the change' });
    expect(within(before).getByText('4 → 3 members')).toBeInTheDocument();
    expect(within(before).getByText('Too small')).toBeInTheDocument();
    const after = within(preview).getByRole('region', { name: 'Team 2 after the change' });
    expect(within(after).getByText('4 → 5 members')).toBeInTheDocument();
    // REQ-60: nothing saved by the preview
    expect(db.configurations[LOCKED].revision).toBe(7);
    expect(membersOf(1)).toContain('Aya Kaya');

    // 6a: team size is a warning, so Save waits for the box
    expect(screen.getByRole('button', { name: 'Save change' })).toBeDisabled();
    await saveChange(user);

    expect(
      await screen.findByText('Change saved. The draft is still hidden from students.'),
    ).toBeInTheDocument();
    expect(membersOf(1)).not.toContain('Aya Kaya');
    expect(membersOf(2)).toContain('Aya Kaya');
    expect(db.configurations[LOCKED].revision).toBe(8); // D34
    expect(within(team(2)).getByText('5 members')).toBeInTheDocument();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);

    // Saved: nothing left to lose, so the way out says so (review on #90)
    expect(screen.getByRole('link', { name: 'Back to teams' })).toHaveAttribute(
      'href',
      `/instructor/projects/${LOCKED}/teams`,
    );
    expect(screen.queryByRole('link', { name: 'Exit without saving' })).not.toBeInTheDocument();

    // A new preview is unsaved again
    const next = membersOf(1)[0]!;
    await user.click(studentIn(1, next));
    await user.click(within(team(2)).getByRole('button', { name: `Move ${next} to Team 2` }));
    await screen.findByText('Preview, not saved');
    expect(screen.getByRole('link', { name: 'Exit without saving' })).toBeInTheDocument();
  });

  it('swaps two students of different teams', async () => {
    const user = userEvent.setup();
    openModify(draft());
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Nour Şahin'));
    await user.click(studentIn(3, 'Karim Jaziri'));
    expect(
      await screen.findByRole('region', { name: 'If you swap Nour Şahin and Karim Jaziri' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('4 → 4 members')).toHaveLength(2);
    await saveChange(user);
    await screen.findByText(/Change saved\./);
    expect(membersOf(1)).toContain('Karim Jaziri');
    expect(membersOf(3)).toContain('Nour Şahin');
  });

  it('places a student who is in no team (REQ-63)', async () => {
    const user = userEvent.setup();
    const config = draft();
    config.unplacedEntries = [member(20, { entryId: 'late', fullName: 'Kenza Messaoudi' })];
    openModify(config);
    expect(await screen.findByText("Kenza Messaoudi isn't in a team yet.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kenza Messaoudi' }));
    expect(
      screen.getByText('Kenza Messaoudi is selected. Choose the team to place them in.'),
    ).toBeInTheDocument();
    await user.click(
      within(team(3)).getByRole('button', { name: 'Place Kenza Messaoudi in Team 3' }),
    );
    expect(
      await screen.findByRole('region', { name: 'If you place Kenza Messaoudi in Team 3' }),
    ).toBeInTheDocument();
    await saveChange(user);
    await screen.findByText(/Change saved\./);
    expect(db.configurations[LOCKED].unplacedEntries).toEqual([]);
    expect(membersOf(3)).toContain('Kenza Messaoudi');
    expect(screen.queryByText("Kenza Messaoudi isn't in a team yet.")).not.toBeInTheDocument();
  });

  it('Undo discards the preview and keeps the saved teams (7a)', async () => {
    const user = userEvent.setup();
    openModify(draft());
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(within(team(3)).getByRole('button', { name: 'Move Aya Kaya to Team 3' }));
    await screen.findByText('Preview, not saved');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText('Preview, not saved')).not.toBeInTheDocument();
    expect(studentIn(1, 'Aya Kaya')).toHaveAttribute('aria-pressed', 'false');
    expect(membersOf(1)).toContain('Aya Kaya');
    expect(db.configurations[LOCKED].revision).toBe(7);
  });

  it('stops a save when the teams changed meanwhile and reloads them (8a)', async () => {
    const user = userEvent.setup();
    openModify(draft());
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(within(team(2)).getByRole('button', { name: 'Move Aya Kaya to Team 2' }));
    await screen.findByText('Preview, not saved');
    db.configurations[LOCKED].revision = 8; // someone else saved a change
    await saveChange(user);
    expect(
      await screen.findByText(
        'The teams changed after you opened this page. The latest version has been loaded; review it and try again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Preview, not saved')).not.toBeInTheDocument();
    expect(membersOf(1)).toContain('Aya Kaya');
  });

  it('clears the preview and the tick after a 409 on save (part 3 review, 8a)', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(
        url('/projects/:projectId/teams/changes'),
        () => HttpResponse.json({ error: { code: 'WARNINGS_NOT_ACKNOWLEDGED' } }, { status: 409 }),
        { once: true },
      ),
    );
    openModify(draft());
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(within(team(2)).getByRole('button', { name: 'Move Aya Kaya to Team 2' }));
    await screen.findByText('Preview, not saved');
    await saveChange(user);
    // "Too small": the move has a warning, so the box was ticked before saving.
    await waitFor(() => expect(screen.queryByText('Preview, not saved')).not.toBeInTheDocument());
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(membersOf(1)).toContain('Aya Kaya');
    expect(db.configurations[LOCKED].revision).toBe(7); // nothing saved

    // A new preview starts unticked.
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(within(team(2)).getByRole('button', { name: 'Move Aya Kaya to Team 2' }));
    await screen.findByText('Preview, not saved');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('keeps the preview when a save fails and saves it once on the second try (8b, 7b)', async () => {
    const user = userEvent.setup();
    const keys: (string | null)[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/teams/changes'))
        keys.push(request.headers.get('Idempotency-Key'));
    });
    server.use(
      http.post(
        url('/projects/:projectId/teams/changes'),
        () => HttpResponse.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 }),
        { once: true },
      ),
    );
    openModify(draft());
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Nour Şahin'));
    await user.click(studentIn(2, 'Ines Arslan'));
    await screen.findByText('Preview, not saved');
    await saveChange(user);
    expect(await screen.findByText('The change was not saved')).toBeInTheDocument();
    expect(screen.getByText('Preview, not saved')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save change' }));
    await screen.findByText(/Change saved\./);
    expect(db.configurations[LOCKED].revision).toBe(8); // applied once
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('after publication, notifies the students of the changed teams (REQ-61)', async () => {
    const user = userEvent.setup();
    openModify(draft());
    db.projectDetails[LOCKED].state = 'published';
    expect(await screen.findByRole('heading', { name: 'Modify teams' })).toBeInTheDocument();
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(studentIn(2, 'Ines Arslan'));
    await screen.findByText('Preview, not saved');
    await saveChange(user);
    expect(
      await screen.findByText('Change saved. The students in the changed teams were notified.'),
    ).toBeInTheDocument();
    const sent = db.notifications.filter(
      (n) => n.type === 'team_changed' && n.projectId === LOCKED,
    );
    expect(sent).toHaveLength(8); // both changed teams, four students each
    expect(new Set(sent.map((n) => n.payload.teamNumber))).toEqual(new Set([1, 2]));
  });

  it('says the change is saved but students were not notified when notifying fails (D32, 9a)', async () => {
    const user = userEvent.setup();
    openModify(draft());
    db.projectDetails[LOCKED].state = 'published';
    db.failNotifications = true;
    await screen.findByRole('region', { name: 'Team 1' });
    await user.click(studentIn(1, 'Aya Kaya'));
    await user.click(studentIn(2, 'Ines Arslan'));
    await screen.findByText('Preview, not saved');
    await saveChange(user);
    expect(
      await screen.findByText('Change saved, but students were not notified.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/were notified\./)).toBeNull();
    expect(db.configurations[LOCKED].revision).toBe(draft().revision + 1); // saved (D34)
    expect(db.notifications.filter((n) => n.type === 'team_changed')).toHaveLength(0);
  });

  it('marks a student without a profile with the "profile incomplete" pill (review on #61)', async () => {
    const config = draft();
    config.teams[0].members[1] = member(1, { fullName: null, profileIncomplete: true });
    openModify(config);
    const button = await screen.findByRole('button', { name: /s1@std\.medipol\.edu\.tr/ });
    expect(within(button).getByText('profile incomplete')).toBeInTheDocument();
    expect(button.textContent).not.toContain('⚠');
  });

  it('says so when there are no teams to edit (2a)', async () => {
    openModify();
    expect(
      await screen.findByText(
        'There are no teams to edit yet. Generate teams on the project page first.',
      ),
    ).toBeInTheDocument();
  });
});

describe('operationFor', () => {
  const a = member(0);
  const b = member(5);
  it('turns the second click into a move, place or swap, or nothing', () => {
    expect(operationFor({ member: a, teamId: 'team-1' }, { teamId: 'team-2' })).toEqual({
      type: 'move',
      entryId: 'entry-0',
      toTeamId: 'team-2',
    });
    expect(operationFor({ member: a, teamId: null }, { teamId: 'team-2' })).toEqual({
      type: 'place',
      entryId: 'entry-0',
      toTeamId: 'team-2',
    });
    expect(operationFor({ member: a, teamId: 'team-1' }, { teamId: 'team-2', member: b })).toEqual({
      type: 'swap',
      entryIdA: 'entry-0',
      entryIdB: 'entry-5',
    });
    expect(operationFor({ member: a, teamId: 'team-1' }, { teamId: 'team-1' })).toBeNull();
    expect(operationFor({ member: a, teamId: null }, { teamId: 'team-1', member: b })).toBeNull();
  });
});
