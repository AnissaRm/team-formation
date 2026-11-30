import type { Schemas } from '../../api';

type Level = Schemas['Level'];

/** What the form edits. A new skill row has no level until the student picks one. */
export interface ProfileDraft {
  skills: { skillId: string; level: Level | null }[];
  roleIds: string[];
  hasExperience: boolean | null;
  workingPreferences: string;
  slots: number[];
}

export function toDraft(profile: Schemas['Profile']): ProfileDraft {
  return {
    skills: profile.skills.map((s) => ({ skillId: s.skillId, level: s.level })),
    roleIds: profile.roles.map((r) => r.id),
    hasExperience: profile.hasExperience,
    workingPreferences: profile.workingPreferences ?? '',
    slots: [...profile.slots].sort((a, b) => a - b),
  };
}

const comparable = (d: ProfileDraft) =>
  JSON.stringify([
    d.skills,
    [...d.roleIds].sort(),
    d.hasExperience,
    d.workingPreferences.trim(),
    [...d.slots].sort((a, b) => a - b),
  ]);

export const sameDraft = (a: ProfileDraft, b: ProfileDraft) => comparable(a) === comparable(b);

/** Every chosen skill needs a level before the form is sent. */
export const hasSkillWithoutLevel = (d: ProfileDraft) => d.skills.some((s) => s.level === null);

/**
 * The PUT body. A missing experience answer is sent as null, so the server names it in
 * error.fields (hasExperience is required in ProfileInput) and nothing is saved.
 */
export function toInput(d: ProfileDraft): Schemas['ProfileInput'] {
  return {
    skills: d.skills.map((s) => ({ skillId: s.skillId, level: s.level as Level })),
    roleIds: d.roleIds,
    hasExperience: d.hasExperience as boolean,
    workingPreferences: d.workingPreferences.trim() || null,
    slots: d.slots,
  };
}

export type ProfileSection =
  'skills' | 'roleIds' | 'hasExperience' | 'slots' | 'workingPreferences';
