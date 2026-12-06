import { z } from 'zod';
import type { Schemas } from '../../api';
import { istanbulInputToUtc, utcToIstanbulInput } from '../../i18n/format';

// Create Project form (SRS 3.2 "Create Project", REQ-30 – 37): values, client-side rules, and the
// conversion to and from the contract. Only title, course name, team-size range and lock date are
// required (decision A7); the requirement sections start empty and may stay empty.

export const LEVELS = [
  'beginner',
  'intermediate',
  'advanced',
] as const satisfies Schemas['Level'][];

/** NumberInput gives '' while the field is empty. */
const count = z.union([z.number(), z.literal('')]);

export interface ProjectFormText {
  required: string;
  minAboveMax: string;
  membersAboveMax: (max: number) => string;
  lockInPast: string;
  wholeNumber: string;
  atLeastOne: string;
  duplicateSkill: string;
  duplicateRole: string;
}

/** REQ-36 on the client: minimum ≤ maximum, members needed ≤ maximum size, lock date in the future. */
export function makeProjectSchema(
  text: ProjectFormText,
  now: () => number = Date.now,
  options: { unchangedLockAt?: string } = {},
) {
  const positive = (value: number | '') => value === '' || (Number.isInteger(value) && value >= 1);
  return z
    .object({
      title: z.string().trim().min(1, text.required),
      courseName: z.string().trim().min(1, text.required),
      description: z.string(),
      emailsText: z.string(),
      singleEmails: z.array(z.string()),
      minTeamSize: count,
      maxTeamSize: count,
      skills: z.array(
        z.object({
          skillId: z.string().min(1, text.required),
          minLevel: z.enum(LEVELS),
          membersNeeded: count,
        }),
      ),
      roles: z.array(
        z.object({
          roleId: z.string().min(1, text.required),
          membersNeeded: count,
        }),
      ),
      experienceRequired: z.boolean(),
      minSharedHours: count,
      requestsEnabled: z.boolean(),
      maxLinks: count,
      lockAt: z.string().min(1, text.required),
    })
    .superRefine((v, ctx) => {
      const issue = (path: (string | number)[], message: string) =>
        ctx.addIssue({ code: 'custom', path, message });

      if (v.minTeamSize === '') issue(['minTeamSize'], text.required);
      else if (!positive(v.minTeamSize)) issue(['minTeamSize'], text.atLeastOne);
      if (v.maxTeamSize === '') issue(['maxTeamSize'], text.required);
      else if (!positive(v.maxTeamSize)) issue(['maxTeamSize'], text.atLeastOne);
      const max = typeof v.maxTeamSize === 'number' ? v.maxTeamSize : null;
      if (typeof v.minTeamSize === 'number' && max !== null && v.minTeamSize > max) {
        issue(['minTeamSize'], text.minAboveMax);
        issue(['maxTeamSize'], text.minAboveMax);
      }

      const seenSkills = new Set<string>();
      v.skills.forEach((row, i) => {
        if (row.skillId && seenSkills.has(row.skillId))
          issue(['skills', i, 'skillId'], text.duplicateSkill);
        seenSkills.add(row.skillId);
        if (row.membersNeeded === '') issue(['skills', i, 'membersNeeded'], text.required);
        else if (!positive(row.membersNeeded))
          issue(['skills', i, 'membersNeeded'], text.atLeastOne);
        else if (max !== null && row.membersNeeded > max)
          issue(['skills', i, 'membersNeeded'], text.membersAboveMax(max));
      });
      const seenRoles = new Set<string>();
      v.roles.forEach((row, i) => {
        if (row.roleId && seenRoles.has(row.roleId))
          issue(['roles', i, 'roleId'], text.duplicateRole);
        seenRoles.add(row.roleId);
        if (row.membersNeeded === '') issue(['roles', i, 'membersNeeded'], text.required);
        else if (!positive(row.membersNeeded))
          issue(['roles', i, 'membersNeeded'], text.atLeastOne);
      });

      if (v.minSharedHours !== '' && (!Number.isInteger(v.minSharedHours) || v.minSharedHours < 0))
        issue(['minSharedHours'], text.wholeNumber);
      if (v.requestsEnabled) {
        if (v.maxLinks === '') issue(['maxLinks'], text.required);
        else if (!positive(v.maxLinks)) issue(['maxLinks'], text.atLeastOne);
      }

      // Edit Project (REQ-38): a lock date that is not changed is not checked again.
      if (v.lockAt && v.lockAt !== options.unchangedLockAt) {
        let lock: number;
        try {
          lock = Date.parse(istanbulInputToUtc(v.lockAt));
        } catch {
          lock = Number.NaN;
        }
        if (Number.isNaN(lock)) issue(['lockAt'], text.required);
        else if (lock <= now()) issue(['lockAt'], text.lockInPast);
      }
    });
}

export type ProjectFormValues = z.infer<ReturnType<typeof makeProjectSchema>>;

export const EMPTY_FORM: ProjectFormValues = {
  title: '',
  courseName: '',
  description: '',
  emailsText: '',
  singleEmails: [],
  minTeamSize: '',
  maxTeamSize: '',
  skills: [],
  roles: [],
  experienceRequired: false,
  minSharedHours: 0,
  requestsEnabled: false,
  maxLinks: '',
  lockAt: '',
};

const num = (value: number | '', fallback: number) => (value === '' ? fallback : value);

/** The POST /projects body. The class list goes through POST .../class-list afterwards. */
export function toProjectCreate(v: ProjectFormValues): Schemas['ProjectCreate'] {
  return {
    title: v.title.trim(),
    courseName: v.courseName.trim(),
    description: v.description.trim(),
    minTeamSize: num(v.minTeamSize, 0),
    maxTeamSize: num(v.maxTeamSize, 0),
    skillRequirements: v.skills.map((s) => ({
      skillId: s.skillId,
      minLevel: s.minLevel,
      membersNeeded: num(s.membersNeeded, 0),
    })),
    roleRequirements: v.roles.map((r) => ({
      roleId: r.roleId,
      membersNeeded: num(r.membersNeeded, 0),
    })),
    experienceRequired: v.experienceRequired,
    minSharedHours: num(v.minSharedHours, 0),
    requestsEnabled: v.requestsEnabled,
    maxLinks: v.requestsEnabled ? num(v.maxLinks, 0) : null,
    lockAt: istanbulInputToUtc(v.lockAt),
  };
}

/** "Copy settings" (REQ-37, flow 3a): every setting of an earlier project, never its class list. */
export function copySettings(
  from: Schemas['ProjectInstructorView'],
  current: ProjectFormValues,
): ProjectFormValues {
  return {
    ...current,
    title: from.title,
    courseName: from.courseName,
    description: from.description,
    minTeamSize: from.minTeamSize,
    maxTeamSize: from.maxTeamSize,
    skills: from.skillRequirements.map((s) => ({
      skillId: s.skillId,
      minLevel: s.minLevel,
      membersNeeded: s.membersNeeded,
    })),
    roles: from.roleRequirements.map((r) => ({ roleId: r.roleId, membersNeeded: r.membersNeeded })),
    experienceRequired: from.experienceRequired,
    minSharedHours: from.minSharedHours,
    requestsEnabled: from.requestsEnabled,
    maxLinks: from.maxLinks ?? '',
    lockAt: utcToIstanbulInput(from.lockAt),
  };
}

/**
 * The PATCH /projects/{id} body (REQ-38): only the settings that differ from the saved project.
 * Both sides go through the same conversion, so formatting alone never counts as a change.
 */
export function toProjectUpdate(
  values: ProjectFormValues,
  saved: Schemas['ProjectInstructorView'],
): Schemas['ProjectUpdate'] {
  const next = toProjectCreate(values);
  const before = toProjectCreate(copySettings(saved, EMPTY_FORM));
  const update: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof Schemas['ProjectCreate'])[]) {
    if (key === 'emails') continue;
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) update[key] = next[key];
  }
  return update as Schemas['ProjectUpdate'];
}

/** Server field keys (contract names, "skillRequirements.0.membersNeeded") -> form field paths. */
export function formPathOf(serverField: string): string | null {
  const [head, ...rest] = serverField.split('.');
  const mapped: Record<string, string> = {
    skillRequirements: 'skills',
    roleRequirements: 'roles',
    emails: 'emailsText',
  };
  const known = new Set([
    'title',
    'courseName',
    'description',
    'minTeamSize',
    'maxTeamSize',
    'experienceRequired',
    'minSharedHours',
    'requestsEnabled',
    'maxLinks',
    'lockAt',
  ]);
  if (head in mapped) return [mapped[head], ...rest].join('.');
  if (known.has(head) && rest.length === 0) return head;
  return null;
}

// --- Class list (REQ-31) --------------------------------------------------------------------

const STUDENT_EMAIL = /^[^@\s]+@std\.medipol\.edu\.tr$/i;

/** Splits pasted text on new lines, commas, semicolons and spaces. */
export function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
}

export interface ClassListPreview {
  /** Unique student addresses that will be sent. */
  valid: string[];
  /** Addresses that are not @std.medipol.edu.tr: listed, never added (flow 5a). */
  invalid: string[];
  /** Repeated addresses: added once (flow 5b). */
  duplicates: number;
}

/** What the class list will look like before it is sent; the server's answer is what counts. */
export function previewClassList(emails: string[]): ClassListPreview {
  const seen = new Set<string>();
  const preview: ClassListPreview = { valid: [], invalid: [], duplicates: 0 };
  for (const email of emails) {
    const key = email.toLowerCase();
    if (!STUDENT_EMAIL.test(email)) preview.invalid.push(email);
    else if (seen.has(key)) preview.duplicates += 1;
    else {
      seen.add(key);
      preview.valid.push(email);
    }
  }
  return preview;
}
