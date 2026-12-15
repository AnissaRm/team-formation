import { screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n';
import { renderUi } from '../test/renderUi';
import { CriterionRow, TeamCard, initialsOf, slotsToRanges, type TeamCardMember } from '.';
import { ComponentGallery } from './dev/ComponentGallery';

describe('slotsToRanges (D3: slot = day * 24 + hour, Monday = 0)', () => {
  it('merges consecutive hours of a day into one range', () => {
    expect(slotsToRanges([9, 10, 11], 'en').map((r) => r.label)).toEqual(['Monday 09:00–12:00']);
  });

  it('keeps gaps and days apart, in week order, whatever the input order', () => {
    expect(slotsToRanges([62, 9, 11, 165, 61], 'en').map((r) => r.label)).toEqual([
      'Monday 09:00–10:00',
      'Monday 11:00–12:00',
      'Wednesday 13:00–15:00',
      'Sunday 21:00–22:00',
    ]);
  });

  it('does not merge 21:00 on one day with 08:00 the next day', () => {
    expect(slotsToRanges([21, 32], 'en').map((r) => r.label)).toEqual([
      'Monday 21:00–22:00',
      'Tuesday 08:00–09:00',
    ]);
  });

  it('uses Turkish day names', () => {
    expect(slotsToRanges([9, 10, 159], 'tr').map((r) => r.label)).toEqual([
      'Pazartesi 09:00–11:00',
      'Pazar 15:00–16:00',
    ]);
  });

  it('returns nothing for no slots and ignores duplicates', () => {
    expect(slotsToRanges([], 'en')).toEqual([]);
    expect(slotsToRanges([9, 9], 'en').map((r) => r.label)).toEqual(['Monday 09:00–10:00']);
  });
});

const student: TeamCardMember = {
  id: '1',
  name: 'Lina Demo',
  isYou: true,
  role: 'UI Designer',
  skills: [{ name: 'Figma', level: 'Advanced' }],
  email: 'lina.demo@std.medipol.edu.tr',
};

describe('TeamCard (REQ-27 – 29)', () => {
  it('student view: team number, subtitle, "You", role, skills with level, email and shared hours', () => {
    renderUi(
      <TeamCard
        number={3}
        subtitle="2 members · emails are visible to your team only"
        members={[student, { id: '2', name: 'Malek Demo', role: 'Tester' }]}
        sharedSlots={[9, 10, 61]}
        note="Malek and Samar linked through a request, so they stay together."
      />,
    );
    const card = screen.getByRole('region', { name: 'Team 3' });
    expect(within(card).getByRole('heading', { name: 'Team 3' })).toBeInTheDocument();
    expect(within(card).getByText('You')).toBeInTheDocument();
    expect(within(card).getByText('Figma · Advanced')).toBeInTheDocument();
    expect(
      within(card).getByRole('link', { name: 'lina.demo@std.medipol.edu.tr' }),
    ).toHaveAttribute('href', 'mailto:lina.demo@std.medipol.edu.tr');
    expect(within(card).getByText('3 h a week')).toBeInTheDocument();
    expect(within(card).getByText('Monday 09:00–11:00')).toBeInTheDocument();
    expect(within(card).getByText('Wednesday 13:00–14:00')).toBeInTheDocument();
    expect(within(card).getByText(/linked through a request/)).toBeInTheDocument();
  });

  it('SEC-3/SEC-4: an email is never shown unless the page passes it', () => {
    renderUi(<TeamCard number={1} members={[{ id: '2', name: 'Malek Demo', role: 'Tester' }]} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  });

  it('instructor view: one compact line per member, no student-only parts', () => {
    renderUi(
      <TeamCard
        number={2}
        members={[{ id: '1', name: 'Malek Demo', details: 'Tester · Java, Git · experienced' }]}
      />,
    );
    expect(screen.getByText('Tester · Java, Git · experienced')).toBeInTheDocument();
    expect(screen.queryByText('You')).not.toBeInTheDocument();
    expect(screen.queryByText("When you're all free")).not.toBeInTheDocument();
  });

  it('D5: a member without a profile shows the Incomplete pill and why', () => {
    renderUi(<TeamCard number={4} members={[{ id: '9', name: 'Deniz Demo', incomplete: true }]} />);
    expect(screen.getByText('Incomplete')).toBeInTheDocument();
    expect(screen.getByText('No profile saved before the lock')).toBeInTheDocument();
  });

  it('shared hours: says so when there is no common hour', () => {
    renderUi(<TeamCard number={5} members={[student]} sharedSlots={[]} />);
    expect(screen.getByText('0 h a week')).toBeInTheDocument();
    expect(screen.getByText('No common free hour yet.')).toBeInTheDocument();
  });

  it('initials follow the language: "ilker yıldız" is IY in EN and İY in TR', async () => {
    const member = { id: '7', name: 'ilker yıldız' };
    const view = renderUi(<TeamCard number={1} members={[member]} />);
    expect(screen.getByText('IY')).toBeInTheDocument();
    view.unmount();
    await setLanguage('tr');
    renderUi(<TeamCard number={1} members={[member]} />);
    expect(screen.getByText('İY')).toBeInTheDocument();
  });

  it('USE-1: Turkish title, labels and day names', async () => {
    await setLanguage('tr');
    renderUi(<TeamCard number={3} members={[student]} sharedSlots={[9]} />);
    expect(screen.getByRole('heading', { name: 'Takım 3' })).toBeInTheDocument();
    expect(screen.getByText('Siz')).toBeInTheDocument();
    expect(screen.getByText('Pazartesi 09:00–10:00')).toBeInTheDocument();
  });
});

describe('initialsOf', () => {
  it('is Turkish-aware and keeps at most two letters', () => {
    expect(initialsOf('ilker yıldız', 'tr')).toBe('İY');
    expect(initialsOf('ilker yıldız', 'en')).toBe('IY');
    expect(initialsOf('  ada  lovelace byron ', 'en')).toBe('AL');
    expect(initialsOf('', 'en')).toBe('');
    expect(initialsOf('ayla.demir@std.medipol.edu.tr', 'en')).toBe('AD');
  });
});

describe('CriterionRow (REQ-55 – 57, REQ-52/56: no score, no percentage)', () => {
  it.each([
    ['covered', 'Covered'],
    ['weak', 'Weak'],
    ['missing', 'Missing'],
    ['met', 'Met'],
    ['notMet', 'Not met'],
  ] as const)('%s shows the fixed label "%s"', (status, label) => {
    renderUi(<CriterionRow label="Required skills" status={status} reason="Why." />);
    expect(screen.getByText('Required skills')).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText('Why.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/%|score/i);
  });

  it('shared hours show "2 h of 3" instead of Met / Not met', () => {
    renderUi(
      <CriterionRow
        label="Shared hours"
        status="notMet"
        hours={{ have: 2, need: 3 }}
        reason="Common hours: Monday 09:00 and Wednesday 13:00."
      />,
    );
    expect(screen.getByText('2 h of 3')).toBeInTheDocument();
    expect(screen.queryByText('Not met')).not.toBeInTheDocument();
  });
});

describe('/dev/components gallery', () => {
  it('shows both TeamCard views and every criterion status', () => {
    renderUi(
      <MemoryRouter>
        <ComponentGallery />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Component gallery' })).toBeInTheDocument();
    // Button and ButtonLink side by side; ButtonLink is a real link.
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('data-kind', 'primary');
    expect(screen.getByRole('link', { name: 'Go to my profile' })).toHaveAttribute(
      'data-kind',
      'primary',
    );
    expect(screen.getAllByRole('region', { name: 'Team 3' })).toHaveLength(2);
    expect(screen.getByRole('grid', { name: 'Shared hours' })).toHaveAttribute(
      'aria-readonly',
      'true',
    );
    for (const label of ['Covered', 'Weak', 'Missing', 'Met', '2 h of 3']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });
});
