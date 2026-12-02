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
  'skill.covered',
  'skill.weak',
  'skill.missing',
  'experience.met_one',
  'experience.met_other',
  'experience.not_met',
  'role.met',
  'role.not_met',
  'sharedHours.met',
  'sharedHours.not_met',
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
      'Needs 2 at Intermediate or higher. The team has 1 at that level and 2 at any level.',
    );
    expect(rows[1]).toHaveTextContent('Required skill · Docker');
    expect(rows[1]).toHaveTextContent('Missing');
    expect(rows[2]).toHaveTextContent('1 member has worked on a project before.');
    expect(rows[3]).toHaveTextContent('Preferred role · Tester');
    expect(rows[3]).toHaveTextContent('Needs 2, but only 1 chose this role.');
    expect(within(rows[4]).getByText('2 h of 3')).toBeInTheDocument();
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
        'Orta veya üzeri seviyede 2 kişi gerekiyor. Takımda bu seviyede 1, herhangi bir seviyede 2 kişi var.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Haftada yalnızca 2 saat birlikte boşlar. En az 3 saat gerekiyor.'),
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

describe('ConfigurationSummaryCard', () => {
  it('shows a count per configured criterion and no combined score', () => {
    renderUi(<ConfigurationSummaryCard summary={summary} />);
    expect(screen.getByText('4 covered · 1 weak · 1 missing')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 teams met')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 teams met')).toBeInTheDocument();
    expect(screen.queryByText('Experience')).not.toBeInTheDocument();
    expect(screen.getByText('1 student had no complete profile at the lock.')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });
});
