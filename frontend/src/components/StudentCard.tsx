import { Avatar } from '@mantine/core';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { components } from '../api/schema';
import { Card, CardFooter, CardHeader, CardSection } from './Card';
import { initialsOf } from './initials';
import { slotsToRanges } from './slotRanges';

export interface StudentCardProps {
  /** A classmate as the contract gives it (StudentCard, Recommendation or TeammateRequest.other). */
  student: components['schemas']['StudentCard'];
  /** e.g. the request's StatusBadge, at the right of the header. */
  status?: ReactNode;
  /** e.g. "Send request" / "Accept" buttons, in the footer at the bottom right. */
  actions?: ReactNode;
}

/**
 * One classmate (Figma frame 13; REQ-17). Renders only the fields one student may see about
 * another (SEC-3): name, skills with levels, preferred roles and shared free hours. Anything
 * else the object carries (email, experience, link counts) is never read, so never shown (REQ-20).
 */
export function StudentCard({ student, status, actions }: StudentCardProps) {
  const { t, i18n } = useTranslation();
  const { fullName, skills, roles, sharedHours, sharedSlots } = student;

  return (
    <Card label={fullName}>
      <CardHeader
        title={fullName}
        leading={
          <Avatar radius="xl" size="md" aria-hidden="true">
            {initialsOf(fullName, i18n.language)}
          </Avatar>
        }
        trailing={status}
      />

      {skills.length > 0 && (
        <CardSection label={t('components.studentCard.skills')}>
          <ul className="ek-student-skills">
            {skills.map((skill) => (
              <li key={skill.skillId} className="ek-student-skill">
                {t('components.studentCard.skillLevel', {
                  skill: skill.name,
                  level: t(`components.studentCard.levels.${skill.level}`),
                })}
              </li>
            ))}
          </ul>
        </CardSection>
      )}

      {roles.length > 0 && (
        <CardSection label={t('components.studentCard.roles')}>
          <p className="ek-student-roles">{roles.map((role) => role.name).join(', ')}</p>
        </CardSection>
      )}

      <CardSection label={t('components.studentCard.sharedHours')}>
        <p className="ek-team-hours-total">
          {t('components.studentCard.hoursWeek', { count: sharedHours })}
        </p>
        {sharedSlots.length === 0 ? (
          <p className="ek-team-meta">{t('components.studentCard.noSharedHours')}</p>
        ) : (
          <ul className="ek-team-ranges">
            {slotsToRanges(sharedSlots, i18n.language).map((range) => (
              <li key={`${range.day}-${range.startHour}`}>{range.label}</li>
            ))}
          </ul>
        )}
      </CardSection>

      {actions && <CardFooter>{actions}</CardFooter>}
    </Card>
  );
}
