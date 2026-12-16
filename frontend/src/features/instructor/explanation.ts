import type { TFunction } from 'i18next';
import type { Schemas } from '../../api';
import type { CriterionStatus } from '../../components';

// Per-team explanations (REQ-55 – 57) and the configuration summary (REQ-52).
// The server sends translation keys with named parameters (backend/app/modules/evaluation/README.md,
// "Explanation keys for English and Turkish"); the texts live in i18n/<lang>/explanation.json, so the
// server key is passed to t() unchanged.

/** params are open in the contract; each value is narrowed where it is read. */
export type ExplanationItem = Schemas['ExplanationItem'];
export type MetCount = Schemas['MetCount'];
/** service.summarize(): null means the criterion is not configured for the project. */
export type ConfigurationSummary = Schemas['ConfigurationSummary'];

/** The parts of the response's evaluation used to show skill and role names. */
export interface ExplanationNames {
  skills: readonly { skillId: string; name?: string }[];
  roles: { items: readonly { roleId: string; name?: string }[] };
}

export interface ExplanationLine {
  /** Unique within one team, for React keys. */
  id: string;
  label: string;
  /** Missing only for the incomplete-profile line, which is a note rather than a criterion. */
  status?: CriterionStatus;
  hours?: { have: number; need: number };
  text: string;
  /** The evaluation no longer names this line's skill or role (4a: the analysis is incomplete). */
  unknown?: true;
}

const STATUS: Record<string, CriterionStatus> = {
  covered: 'covered',
  weak: 'weak',
  missing: 'missing',
  met: 'met',
  not_met: 'notMet',
};

const num = (value: unknown) => Number(value ?? 0);

/** Turns the server's items into translated lines, in the server's order. */
export function explanationLines(
  items: readonly ExplanationItem[],
  names: ExplanationNames,
  t: TFunction,
): ExplanationLine[] {
  return items.map((item, index) => {
    const [, criterion = '', outcome = ''] = item.key.split('.');
    const { params } = item;
    const id = `${index}-${item.key}`;
    const status = STATUS[outcome];

    switch (criterion) {
      case 'skill': {
        const known = names.skills.find((skill) => skill.skillId === params.skillId)?.name;
        const name = known ?? t('explanation.unknownSkill');
        const level = t(`instructor.level.${String(params.minLevel)}`);
        const qualified = num(params.membersQualified);
        const need = t('explanation.need.skill', {
          skill: name,
          level,
          count: num(params.membersNeeded),
        });
        // Covered counts who qualifies; weak and missing count who lists the skill at all.
        const have = t(item.key, {
          ...params,
          count: outcome === 'covered' ? qualified : num(params.membersWithSkill),
          context: outcome === 'weak' && qualified === 0 ? 'none' : undefined,
        });
        return {
          id,
          status,
          label: t('explanation.label.skill', { name }),
          text: `${need} ${have}`,
          ...(known === undefined && { unknown: true as const }),
        };
      }
      case 'role': {
        const known = names.roles.items.find((role) => role.roleId === params.roleId)?.name;
        const name = known ?? t('explanation.unknownRole');
        const need = t('explanation.need.role', { role: name, count: num(params.membersNeeded) });
        const have = t(item.key, { ...params, count: num(params.membersWithRole) });
        return {
          id,
          status,
          label: t('explanation.label.role', { name }),
          text: `${need} ${have}`,
          ...(known === undefined && { unknown: true as const }),
        };
      }
      case 'experience':
        return {
          id,
          status,
          label: t('explanation.label.experience'),
          text: t(item.key, { ...params, count: num(params.experiencedCount) }),
        };
      case 'sharedHours':
        return {
          id,
          status,
          label: t('explanation.label.sharedHours'),
          hours: { have: num(params.hours), need: num(params.minimum) },
          text: t(item.key, { ...params, count: num(params.hours) }),
        };
      default:
        // explanation.profile.incomplete, and any key added later: shown as a plain note.
        return {
          id,
          label: t('explanation.label.profile'),
          text: t(item.key, { ...params, count: num(params.count) }),
        };
    }
  });
}
