import { Avatar } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardSection } from './Card';
import { initialsOf } from './initials';
import { slotsToRanges } from './slotRanges';
import { StatusBadge } from './StatusBadge';

export interface TeamCardMember {
  id: string;
  name: string;
  /** Marks the signed-in student ("You"). */
  isYou?: boolean;
  /** Preferred role, already translated or a shared-list name. */
  role?: string;
  /** Student view: each skill with its level, already translated ("Figma · Advanced"). */
  skills?: { name: string; level: string }[];
  /** Instructor view: one compact line, e.g. "Tester · Java, Git · experienced". */
  details?: string;
  /** Only rendered when passed: the page decides who may see it (SEC-3, SEC-4). */
  email?: string;
  /** No profile saved before the lock (D5). Instructor view only. */
  incomplete?: boolean;
  /** A neutral line under the member, e.g. "No skills or roles listed" (student view). */
  note?: string;
}

export interface TeamCardProps {
  number: number;
  /** e.g. "4 members · emails are visible to your team only" */
  subtitle?: ReactNode;
  /** e.g. a "Copy all emails" button */
  action?: ReactNode;
  members: TeamCardMember[];
  /** Slots where every member is free (day * 24 + hour, Monday = 0). Omit to hide the section. */
  sharedSlots?: readonly number[];
  /** The title's level: 2 right under the page's h1, 3 (the default) inside a section. */
  headingLevel?: 2 | 3;
  /** e.g. "Malek and Samar linked through a request, so they stay together." */
  note?: ReactNode;
}

/**
 * One team (Figma frames 17 and 26). Presentational only: it shows exactly the fields it is
 * given, never fetches and never decides who may see what.
 */
export function TeamCard({
  number,
  subtitle,
  action,
  members,
  sharedSlots,
  headingLevel = 3,
  note,
}: TeamCardProps) {
  const { t, i18n } = useTranslation();
  const phone = useMediaQuery('(max-width: 600px)');
  const title = t('components.team.title', { number });
  const Title = `h${headingLevel}` as const;

  return (
    <Card label={title}>
      <header className="ek-card-header ek-team-header">
        <div className="ek-card-header-text">
          <Title className="ek-card-title">{title}</Title>
          {subtitle && <p className="ek-team-subtitle">{subtitle}</p>}
        </div>
        {action}
      </header>

      <CardSection label={t('components.team.members')}>
        <ul className="ek-team-members">
          {members.map((member) => (
            <li key={member.id} className="ek-team-member">
              <Avatar radius="xl" size="md" aria-hidden="true">
                {initialsOf(member.name, i18n.language)}
              </Avatar>
              <div className="ek-team-member-text">
                <p className="ek-team-member-name">
                  {member.name}
                  {member.isYou && <span className="ek-team-you">{t('components.team.you')}</span>}
                </p>
                {member.role && <p className="ek-team-meta">{member.role}</p>}
                {member.skills && member.skills.length > 0 && (
                  <>
                    <span className="ek-card-label">{t('components.team.skills')}</span>
                    <ul className="ek-team-skills">
                      {member.skills.map((skill) => (
                        <li key={skill.name} className="ek-team-skill">
                          {skill.name} · {skill.level}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {member.details && <p className="ek-team-meta">{member.details}</p>}
                {member.note && <p className="ek-team-meta">{member.note}</p>}
                {member.email && (
                  <a className="ek-team-email" href={`mailto:${member.email}`}>
                    {member.email}
                  </a>
                )}
                {member.incomplete && (
                  <span className="ek-team-incomplete">
                    <StatusBadge kind="caution" label={t('components.team.incomplete')} />
                    <span className="ek-team-meta">{t('components.team.noProfile')}</span>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardSection>

      {sharedSlots && (
        <CardSection label={t('components.team.sharedHours')}>
          <p className="ek-team-hours-total">
            {t(phone ? 'components.team.hoursShort' : 'components.team.hoursWeek', {
              count: sharedSlots.length,
            })}
          </p>
          {sharedSlots.length === 0 ? (
            <p className="ek-team-meta">{t('components.team.noSharedHours')}</p>
          ) : (
            <ul className="ek-team-ranges">
              {slotsToRanges(sharedSlots, i18n.language).map((range) => (
                <li key={`${range.day}-${range.startHour}`}>{range.label}</li>
              ))}
            </ul>
          )}
        </CardSection>
      )}

      {note && <p className="ek-team-note">{note}</p>}
    </Card>
  );
}
