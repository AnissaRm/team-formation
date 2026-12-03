import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { i18n, setLanguage } from '../../i18n';
import { resources } from '../../i18n/resources';
import { renderUi } from '../../test/renderUi';
import { ConfigurationSummaryCard } from './ConfigurationSummaryCard';
import {
  explanationLines,
  type ConfigurationSummary,
  type ExplanationItem,
  type ExplanationNames,
} from './explanation';
import { TeamExplanationList } from './TeamExplanationList';

const PYTHON = '00000000-0000-0000-0000-000000000064';
const DOCKER = '00000000-0000-0000-0000-000000000065';
const TESTER = '00000000-0000-0000-0000-0000000000c8';
const LEADER = '00000000-0000-0000-0000-0000000000c9';

// The example params of backend/app/modules/evaluation/README.md.
const items: ExplanationItem[] = [
  {
    key: 'explanation.skill.weak',
    params: {
      skillId: PYTHON,
      minLevel: 'intermediate',
      membersNeeded: 2,
      membersQualified: 1,
      membersWithSkill: 2,
    },
  },
  {
    key: 'explanation.skill.missing',
    params: {
      skillId: DOCKER,
      minLevel: 'advanced',
      membersNeeded: 1,
      membersQualified: 0,
      membersWithSkill: 0,
    },
  },
  { key: 'explanation.experience.met', params: { experiencedCount: 1 } },
  {
    key: 'explanation.role.not_met',
    params: { roleId: TESTER, membersNeeded: 2, membersWithRole: 1 },
  },
  { key: 'explanation.sharedHours.not_met', params: { hours: 2, minimum: 3 } },
  { key: 'explanation.profile.incomplete', params: { count: 1 } },
];

const evaluation: ExplanationNames = {
  skills: [
    { skillId: PYTHON, name: 'Python' },
    { skillId: DOCKER, name: 'Docker' },
  ],
  roles: { items: [{ roleId: TESTER, name: 'Tester' }] },
};

const summary: ConfigurationSummary = {
  requiredSkills: { covered: 4, weak: 1, missing: 1 },
  experience: null,
  preferredRoles: { met: 1, total: 2 },
  sharedHours: { met: 2, total: 2 },
  profileIncompleteCount: 1,
};

type Tree = { [key: string]: string | Tree };
const ALL_KEYS = [
  'skill.covered_one',
  'skill.covered_other',
  'skill.weak_one',
  'skill.weak_other',
  'skill.weak_none_one',
  'skill.weak_none_other',
  'skill.missing',
  'experience.met_one',
  'experience.met_other',
  'experience.not_met',
  'role.met_one',
  'role.met_other',
  'role.not_met_zero',
  'role.not_met_one',
  'role.not_met_other',
  'sharedHours.met_one',
  'sharedHours.met_other',
  'sharedHours.not_met_one',
  'sharedHours.not_met_other',
  'profile.incomplete_one',
  'profile.incomplete_other',
];

describe('explanation translations', () => {
  it('has every server key in English and Turkish', () => {
    for (const language of ['en', 'tr'] as const) {
      const tree = resources[language].translation as Tree;
      for (const key of ALL_KEYS) {
        expect(tree.explanation, `${language} explanation.${key}`).toHaveProperty(key);
      }
    }
  });
});

describe('TeamExplanationList', () => {
  it('shows each item with its name, status and parameters, in the server order', () => {
    renderUi(<TeamExplanationList items={items} evaluation={evaluation} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('Required skill · Python');
    expect(rows[0]).toHaveTextContent('Weak');
    expect(rows[0]).toHaveTextContent(
      'Python needs 2 people at Intermediate. 2 list it, but only 1 at that level.',
    );
    expect(rows[1]).toHaveTextContent('Required skill · Docker');
    expect(rows[1]).toHaveTextContent('Missing');
    expect(rows[1]).toHaveTextContent('Docker needs 1 person at Advanced. Nobody lists it.');
    expect(rows[2]).toHaveTextContent('1 member has previous project experience.');
    expect(rows[3]).toHaveTextContent('Preferred role · Tester');
    expect(rows[3]).toHaveTextContent('Tester needs 2 members. Only 1 member prefers this role.');
    expect(within(rows[4]).getByText('2 h of 3')).toBeInTheDocument();
    expect(rows[4]).toHaveTextContent(
      'The team shares 2 hours per week; the project minimum is 3.',
    );
    // Frame 26: the incomplete profile is a marker beside the student, not a row here.
    expect(screen.queryByText(/complete profile/)).not.toBeInTheDocument();
  });

  it('leaves out experience when the server sends no experience item', () => {
    renderUi(
      <TeamExplanationList
        items={items.filter((item) => !item.key.startsWith('explanation.experience'))}
        evaluation={evaluation}
      />,
    );
    expect(screen.queryByText('Experience')).not.toBeInTheDocument();
  });

  it('falls back to a clear label when a name is not in the response', () => {
    renderUi(
      <TeamExplanationList
        items={items.slice(0, 1)}
        evaluation={{ skills: [], roles: { items: [] } }}
      />,
    );
    expect(screen.getByText('Required skill · Skill no longer in the list')).toBeInTheDocument();
  });

  it('speaks Turkish', async () => {
    await setLanguage('tr');
    renderUi(<TeamExplanationList items={items} evaluation={evaluation} />);
    expect(
      screen.getByText(
        'Python için seviyesi en az Orta olan 2 kişi gerekiyor. 2 kişi bu beceriyi belirtiyor, ancak yalnızca 1 kişi bu seviyede.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Takımın haftada 2 saat ortak zamanı var; proje için en az 3 saat gerekiyor.',
      ),
    ).toBeInTheDocument();
  });
});

describe('explanationLines', () => {
  it('still translates the incomplete-profile key and the unmet experience key', () => {
    const lines = explanationLines(
      [
        { key: 'explanation.experience.not_met', params: { experiencedCount: 0 } },
        { key: 'explanation.profile.incomplete', params: { count: 2 } },
      ],
      evaluation,
      i18n.t,
    );
    expect(lines[0].text).toBe('No complete profile reports previous project experience.');
    expect(lines[1].text).toBe('2 members had no complete profile at the lock.');
    expect(lines[1].status).toBeUndefined();
  });
});

describe('frame 26 wording', () => {
  it('matches the frame for a weak skill nobody qualifies for and a role nobody prefers', () => {
    const lines = explanationLines(
      [
        {
          key: 'explanation.skill.weak',
          params: {
            skillId: PYTHON,
            minLevel: 'intermediate',
            membersNeeded: 2,
            membersQualified: 0,
            membersWithSkill: 1,
          },
        },
        {
          key: 'explanation.role.not_met',
          params: { roleId: LEADER, membersNeeded: 1, membersWithRole: 0 },
        },
      ],
      { ...evaluation, roles: { items: [{ roleId: LEADER, name: 'Team Leader' }] } },
      i18n.t,
    );
    expect(lines[0].text).toBe(
      'Python needs 2 people at Intermediate. 1 lists it, but none qualify.',
    );
    expect(lines[1].text).toBe('Team Leader needs 1 member. No member prefers this role.');
  });
});

describe('ConfigurationSummaryCard', () => {
  it('shows a count per configured criterion and no combined score', () => {
    renderUi(<ConfigurationSummaryCard summary={summary} />);
    expect(screen.getByText('4 Covered / 1 Weak / 1 Missing')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 teams Met')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 teams Met')).toBeInTheDocument();
    expect(screen.queryByText('Experience')).not.toBeInTheDocument();
    expect(screen.getByText('1 student had no complete profile at the lock.')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });
});
