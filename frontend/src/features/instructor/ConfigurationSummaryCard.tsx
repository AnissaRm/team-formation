import { useTranslation } from 'react-i18next';
import { Card, CardSection } from '../../components';
import type { ConfigurationSummary } from './explanation';
import './instructor.css';

export interface ConfigurationSummaryCardProps {
  summary: ConfigurationSummary;
  /** e.g. "Draft" or "Alternative 2", already translated. Defaults to the summary title. */
  title?: string;
}

/**
 * Counts per criterion for one configuration (REQ-52), in the Teams page's words
 * (teamsPage.criteria / teamsPage.summary, as agreed on #54 and #62), so the two never drift. Shows each criterion on its own and never
 * a combined score. Criteria the project does not configure (null) are left out.
 */
export function ConfigurationSummaryCard({ summary, title }: ConfigurationSummaryCardProps) {
  const { t } = useTranslation();
  const heading = title ?? t('explanation.summary.title');
  const { requiredSkills: skills } = summary;
  const hasSkills = skills.covered + skills.weak + skills.missing > 0;

  const rows: { label: string; value: string }[] = [];
  if (hasSkills) {
    rows.push({
      label: t('teamsPage.criteria.requiredSkills'),
      value: t('teamsPage.summary.skillCounts', skills),
    });
  }
  if (summary.experience) {
    rows.push({
      label: t('teamsPage.criteria.experience'),
      value: t('teamsPage.summary.met', { ...summary.experience }),
    });
  }
  if (summary.preferredRoles) {
    rows.push({
      label: t('teamsPage.criteria.preferredRoles'),
      value: t('teamsPage.summary.met', { ...summary.preferredRoles }),
    });
  }
  rows.push({
    label: t('teamsPage.criteria.sharedHours'),
    value: t('teamsPage.summary.met', { ...summary.sharedHours }),
  });

  return (
    <Card label={heading}>
      <header className="ek-card-header">
        <h3 className="ek-card-title">{heading}</h3>
      </header>
      <CardSection>
        <dl className="ek-summary">
          {rows.map((row) => (
            <div key={row.label} className="ek-summary-row">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        {summary.profileIncompleteCount > 0 && (
          <p className="ek-team-meta">
            {t('explanation.summary.incomplete', { count: summary.profileIncompleteCount })}
          </p>
        )}
      </CardSection>
    </Card>
  );
}
