import { describe, expect, it } from 'vitest';
import type { Schemas } from '../../api';
import { inputWith, requirementsCheck } from './requirements';

// D25 project requirements check (Figma 12 / 12b): the per-row comparison and the PUT /profile body.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REACT = id(102);
const SQL = id(103);
const PYTHON = id(100);
const FRONT_END = id(203);
const TESTER = id(205);

const project: Pick<Schemas['ProjectStudentView'], 'skillRequirements' | 'roleRequirements'> = {
  skillRequirements: [
    { skillId: REACT, name: 'React', minLevel: 'advanced', membersNeeded: 1 },
    { skillId: SQL, name: 'SQL', minLevel: 'intermediate', membersNeeded: 2 },
    { skillId: PYTHON, name: 'Python', minLevel: 'beginner', membersNeeded: 1 },
  ],
  roleRequirements: [
    { roleId: FRONT_END, name: 'Front-End Developer', membersNeeded: 1 },
    { roleId: TESTER, name: 'Tester', membersNeeded: 2 },
  ],
};

const profile: Schemas['Profile'] = {
  skills: [
    { skillId: REACT, name: 'React', level: 'intermediate' },
    { skillId: SQL, name: 'SQL', level: 'advanced' },
  ],
  roles: [{ id: FRONT_END, name: 'Front-End Developer' }],
  hasExperience: false,
  workingPreferences: 'Evenings',
  slots: [34, 9, 10],
  isComplete: true,
  versionNo: 2,
  savedAt: '2026-12-01T10:00:00Z',
};

describe('requirements check (D25)', () => {
  it('marks each skill Covered, Below the level or Missing against the minimum level', () => {
    const { skills } = requirementsCheck(project, profile);
    expect(skills.map((s) => [s.name, s.yourLevel, s.status])).toEqual([
      ['React', 'intermediate', 'below'],
      ['SQL', 'advanced', 'covered'], // above the minimum counts as covered
      ['Python', null, 'missing'],
    ]);
  });

  it('marks each preferred role Chosen or Not chosen, with the number per team', () => {
    const { roles } = requirementsCheck(project, profile);
    expect(roles.map((r) => [r.name, r.membersNeeded, r.chosen])).toEqual([
      ['Front-End Developer', 1, true],
      ['Tester', 2, false],
    ]);
  });

  it('counts the rows the student could still add or raise', () => {
    expect(requirementsCheck(project, profile).open).toBe(3); // React, Python, Tester
  });

  it('has no rows when the project lists no requirements (A7)', () => {
    expect(requirementsCheck({ skillRequirements: [], roleRequirements: [] }, profile)).toEqual({
      skills: [],
      roles: [],
      open: 0,
    });
  });

  it('compares an empty profile: every skill Missing, no role chosen (D5)', () => {
    const check = requirementsCheck(project, { skills: [], roles: [] });
    expect(check.skills.every((s) => s.status === 'missing')).toBe(true);
    expect(check.roles.some((r) => r.chosen)).toBe(false);
  });
});

describe('the profile sent for one change (REQ-8, REQ-9)', () => {
  it('raises a skill to the level and keeps everything else', () => {
    expect(inputWith(profile, { kind: 'skill', skillId: REACT, level: 'advanced' })).toEqual({
      skills: [
        { skillId: REACT, level: 'advanced' },
        { skillId: SQL, level: 'advanced' },
      ],
      roleIds: [FRONT_END],
      hasExperience: false,
      workingPreferences: 'Evenings',
      slots: [9, 10, 34],
    });
  });

  it('adds a missing skill at the level', () => {
    const input = inputWith(profile, { kind: 'skill', skillId: PYTHON, level: 'beginner' });
    expect(input.skills).toEqual([
      { skillId: REACT, level: 'intermediate' },
      { skillId: SQL, level: 'advanced' },
      { skillId: PYTHON, level: 'beginner' },
    ]);
  });

  it('adds a role once', () => {
    expect(inputWith(profile, { kind: 'role', roleId: TESTER }).roleIds).toEqual([
      FRONT_END,
      TESTER,
    ]);
    expect(inputWith(profile, { kind: 'role', roleId: FRONT_END }).roleIds).toEqual([FRONT_END]);
  });
});
