import { describe, expect, it } from 'vitest';
import type { Schemas } from '../../api';
import {
  copySettings,
  EMPTY_FORM,
  formPathOf,
  makeProjectSchema,
  previewClassList,
  splitEmails,
  toProjectCreate,
  type ProjectFormValues,
} from './projectForm';

const text = {
  required: 'required',
  minAboveMax: 'minAboveMax',
  membersAboveMax: (max: number) => `membersAboveMax ${max}`,
  lockInPast: 'lockInPast',
  wholeNumber: 'wholeNumber',
  atLeastOne: 'atLeastOne',
  duplicateSkill: 'duplicateSkill',
  duplicateRole: 'duplicateRole',
};
const NOW = Date.parse('2026-11-27T12:00:00Z');
const schema = makeProjectSchema(text, () => NOW);

const valid: ProjectFormValues = {
  ...EMPTY_FORM,
  title: 'Term project',
  courseName: 'SE 301',
  minTeamSize: 3,
  maxTeamSize: 5,
  lockAt: '2026-12-10T23:59', // Istanbul time
};

function problems(values: ProjectFormValues) {
  const result = schema.safeParse(values);
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]));
}

describe('Create Project rules on the client (REQ-36, A7)', () => {
  it('needs only title, course, team-size range and lock date', () => {
    expect(problems(valid)).toEqual({});
    expect(Object.keys(problems(EMPTY_FORM)).sort()).toEqual(
      ['courseName', 'lockAt', 'maxTeamSize', 'minTeamSize', 'title'].sort(),
    );
  });

  it('highlights both team-size fields when the minimum is larger than the maximum', () => {
    expect(problems({ ...valid, minTeamSize: 6, maxTeamSize: 4 })).toEqual({
      minTeamSize: 'minAboveMax',
      maxTeamSize: 'minAboveMax',
    });
  });

  it('rejects a skill needed by more members than the maximum team size', () => {
    const skills = [{ skillId: 's1', minLevel: 'advanced' as const, membersNeeded: 6 }];
    expect(problems({ ...valid, skills })).toEqual({
      'skills.0.membersNeeded': 'membersAboveMax 5',
    });
  });

  it('rejects a lock date in the past (Istanbul time)', () => {
    // 27 Nov 14:59 in Istanbul is 11:59 UTC, one minute before "now".
    expect(problems({ ...valid, lockAt: '2026-11-27T14:59' })).toEqual({ lockAt: 'lockInPast' });
    expect(problems({ ...valid, lockAt: '2026-11-27T15:01' })).toEqual({});
  });

  it('needs a maximum number of requests only when requests are on', () => {
    expect(problems({ ...valid, requestsEnabled: true })).toEqual({ maxLinks: 'required' });
    expect(problems({ ...valid, requestsEnabled: true, maxLinks: 2 })).toEqual({});
  });

  it('rejects the same skill twice and a skill row without a skill', () => {
    const row = { skillId: 's1', minLevel: 'beginner' as const, membersNeeded: 1 };
    expect(problems({ ...valid, skills: [row, row, { ...row, skillId: '' }] })).toEqual({
      'skills.1.skillId': 'duplicateSkill',
      'skills.2.skillId': 'required',
    });
  });
});

describe('conversion to the contract', () => {
  it('sends UTC, null maxLinks when requests are off, and no class list', () => {
    const body = toProjectCreate({ ...valid, maxLinks: 3, emailsText: 'a@std.medipol.edu.tr' });
    expect(body).toMatchObject({
      title: 'Term project',
      minTeamSize: 3,
      maxTeamSize: 5,
      lockAt: '2026-12-10T20:59:00Z',
      requestsEnabled: false,
      maxLinks: null,
    });
    expect(body).not.toHaveProperty('emails');
  });

  it('copies every setting of an earlier project but never its class list (REQ-37)', () => {
    const earlier = {
      title: 'Old',
      courseName: 'SE 201',
      description: 'd',
      minTeamSize: 4,
      maxTeamSize: 5,
      skillRequirements: [
        { skillId: 's1', name: 'SQL', minLevel: 'intermediate', membersNeeded: 2 },
      ],
      roleRequirements: [{ roleId: 'r1', name: 'Tester', membersNeeded: 1 }],
      experienceRequired: true,
      minSharedHours: 3,
      requestsEnabled: true,
      maxLinks: 2,
      lockAt: '2026-12-10T20:59:00Z',
    } as Schemas['ProjectInstructorView'];
    const current = { ...EMPTY_FORM, emailsText: 'keep@std.medipol.edu.tr', singleEmails: ['x'] };
    const copied = copySettings(earlier, current);
    expect(copied).toMatchObject({
      title: 'Old',
      skills: [{ skillId: 's1', minLevel: 'intermediate', membersNeeded: 2 }],
      roles: [{ roleId: 'r1', membersNeeded: 1 }],
      experienceRequired: true,
      maxLinks: 2,
      lockAt: '2026-12-10T23:59',
      emailsText: 'keep@std.medipol.edu.tr',
      singleEmails: ['x'],
    });
  });

  it('maps the server field keys of a 422 to the form fields', () => {
    expect(formPathOf('skillRequirements.0.membersNeeded')).toBe('skills.0.membersNeeded');
    expect(formPathOf('roleRequirements.1.roleId')).toBe('roles.1.roleId');
    expect(formPathOf('lockAt')).toBe('lockAt');
    expect(formPathOf('emails')).toBe('emailsText');
    expect(formPathOf('somethingElse')).toBeNull();
  });
});

describe('class list preview (REQ-31)', () => {
  it('splits pasted text and lists invalid and repeated addresses', () => {
    const emails = splitEmails(
      'a@std.medipol.edu.tr, b@std.medipol.edu.tr;\nA@std.medipol.edu.tr  teacher@medipol.edu.tr\nnot-an-email',
    );
    expect(previewClassList(emails)).toEqual({
      valid: ['a@std.medipol.edu.tr', 'b@std.medipol.edu.tr'],
      invalid: ['teacher@medipol.edu.tr', 'not-an-email'],
      duplicates: 1,
    });
  });
});
