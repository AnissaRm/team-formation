import { useTranslation } from 'react-i18next';
import { CardSection, CriterionRow, StatusBadge } from '../../components';
import { explanationLines, type ExplanationItem, type ExplanationNames } from './explanation';
import './instructor.css';

export interface TeamExplanationListProps {
  /** TeamExplanation.items, in the order the server sends them. */
  items: readonly ExplanationItem[];
  /** TeamExplanation.evaluation, used for skill and role names. */
  evaluation: ExplanationNames;
}

/**
 * Why a team looks the way it does (REQ-55 – 57). Instructor only: the explanation endpoint
 * answers 403 to students, and the student team page never renders this component.
 * Experience appears only when the server sends it, i.e. when the project requires it.
 */
export function TeamExplanationList({ items, evaluation }: TeamExplanationListProps) {
  const { t } = useTranslation();
  const lines = explanationLines(items, evaluation, t);

  return (
    <CardSection label={t('explanation.title')}>
      {lines.length === 0 ? (
        <p className="ek-team-meta">{t('explanation.empty')}</p>
      ) : (
        <ul className="ek-explanation-list">
          {lines.map((line) => (
            <li key={line.id}>
              {line.status ? (
                <CriterionRow
                  label={line.label}
                  status={line.status}
                  hours={line.hours}
                  reason={line.text}
                />
              ) : (
                <p className="ek-explanation-note">
                  <StatusBadge kind="caution" label={line.label} /> {line.text}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </CardSection>
  );
}
