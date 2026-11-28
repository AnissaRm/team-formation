import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusBadge, type StatusKind } from './StatusBadge';

/**
 * The fixed labels (hard rule): Covered / Weak / Missing for skills; Met / Not met for
 * experience, roles and shared hours. There is never a combined score or percentage (REQ-52, REQ-56).
 */
export type CriterionStatus = 'covered' | 'weak' | 'missing' | 'met' | 'notMet';

const KIND: Record<CriterionStatus, StatusKind> = {
  covered: 'positive',
  met: 'positive',
  weak: 'caution',
  missing: 'negative',
  notMet: 'negative',
};

export interface CriterionRowProps {
  /** e.g. "Required skills", already translated */
  label: string;
  status: CriterionStatus;
  /** Shared hours only: the pill shows "2 h of 3" instead of Met / Not met. */
  hours?: { have: number; need: number };
  /** e.g. "Python needs 2 people at Intermediate. Samar has it at Beginner." */
  reason?: ReactNode;
}

/**
 * One criterion of a team (Figma frame 26; REQ-55 – 57). Renders what it is given: the page
 * leaves out the Experience row when experience is not required (REQ-46 b).
 */
export function CriterionRow({ label, status, hours, reason }: CriterionRowProps) {
  const { t } = useTranslation();
  const pill = hours
    ? t('components.criterion.hoursOf', { have: hours.have, need: hours.need })
    : t(`components.criterion.${status}`);
  return (
    <div className="ek-criterion">
      <span className="ek-criterion-label">{label}</span>
      <StatusBadge kind={KIND[status]} label={pill} />
      {reason && <p className="ek-criterion-reason">{reason}</p>}
    </div>
  );
}
