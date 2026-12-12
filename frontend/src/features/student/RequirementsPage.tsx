import { Anchor, Skeleton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { client, errorMessage, hasErrorCode, unwrap, type Schemas } from '../../api';
import { Button, StatusBadge, type StatusKind } from '../../components';
import { formatDateTime } from '../../i18n/format';
import {
  requirementsCheck,
  useStudentProject,
  type RoleRow,
  type SkillRow,
  type SkillStatus,
} from './requirements';
import './requirements.css';

const profileKey = ['profile'] as const;

const SKILL_KIND: Record<SkillStatus, StatusKind> = {
  covered: 'positive',
  below: 'caution',
  missing: 'negative',
};

/** Re-renders once the lock date passes, so an open page turns read-only on its own (REQ-12). */
function useLockPassed(lockAt: string | undefined): boolean {
  const [now, setNow] = useState(() => Date.now());
  const at = lockAt ? Date.parse(lockAt) : NaN;
  useEffect(() => {
    if (Number.isNaN(at) || at <= now) return;
    const wait = Math.min(at - now, 2 ** 31 - 1); // setTimeout's limit; it checks again then
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [at, now]);
  return !Number.isNaN(at) && at <= now;
}

/**
 * Project requirements (D25; Figma frames 12 / 12b): the project's required skills and preferred
 * roles next to the student's one profile, each on its own row. After the lock the page is read-only (REQ-12) and compares with the live profile (Lina, 9 Dec).
 */
export function RequirementsPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const project = useStudentProject(id);
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: () => unwrap(client.GET('/profile')),
    meta: { silent: true }, // this page shows its own error with Try again (USE-5)
  });
  const lockPassed = useLockPassed(project.data?.lockAt);

  if (hasErrorCode(project.error, 'NOT_FOUND')) return <NotAvailable />;

  const failed = project.isError ? project.error : profile.isError ? profile.error : null;
  if (failed)
    return (
      <div className="ek-req">
        <BackLink />
        <div className="ek-req-notice" data-tone="negative" role="alert">
          <p>{errorMessage(failed)}</p>
          <div>
            <Button
              kind="secondary"
              loading={project.isFetching || profile.isFetching}
              onClick={() => {
                if (project.isError) void project.refetch();
                if (profile.isError) void profile.refetch();
              }}
            >
              {t('common.status.retry')}
            </Button>
          </div>
        </div>
      </div>
    );

  if (!project.data || !profile.data)
    return (
      <div className="ek-req" role="status" aria-label={t('student.requirements.loading')}>
        <BackLink />
        <Skeleton height={14} width={90} />
        <Skeleton height={34} width="60%" />
        <Skeleton height={220} radius="lg" />
      </div>
    );

  const locked = project.data.state !== 'open' || lockPassed;
  return <Requirements project={project.data} profile={profile.data} locked={locked} />;
}

function Requirements({
  project,
  profile,
  locked,
}: {
  project: Schemas['ProjectStudentView'];
  profile: Schemas['Profile'];
  locked: boolean;
}) {
  const { t } = useTranslation();
  const phone = useMediaQuery('(max-width: 600px)');

  const check = requirementsCheck(project, profile);
  const incomplete = !profile.isComplete;
  const date = formatDateTime(project.lockAt);
  const empty = check.skills.length === 0 && check.roles.length === 0;

  return (
    <div className="ek-req">
      <BackLink />
      <header className="ek-req-header">
        <p className="ek-req-eyebrow">
          {t('student.requirements.eyebrow', {
            course: project.courseName,
            project: project.title,
          })}
        </p>
        <h1>{t(locked ? 'student.requirements.titleLocked' : 'student.requirements.title')}</h1>
        {!locked && (
          <p className="ek-req-intro">
            {t(phone ? 'student.requirements.introShort' : 'student.requirements.intro', { date })}
          </p>
        )}
      </header>

      {locked && (
        // 12b: read-only after the lock; the project uses the profile as saved then (REQ-12).
        <div className="ek-req-notice" data-tone="info">
          <p>
            {t(phone ? 'student.requirements.lockedShort' : 'student.requirements.locked', {
              date,
            })}
          </p>
        </div>
      )}
      {!locked && incomplete && (
        // D5: an incomplete profile can't be saved from here (PUT /profile checks all of it).
        <div className="ek-req-notice" data-tone="caution">
          <p>{t('student.requirements.incomplete')}</p>
          <Anchor component={Link} to="/student/profile" size="sm">
            {t('student.requirements.toProfile')}
          </Anchor>
        </div>
      )}
      {empty ? (
        // A7: requirements are optional.
        <p className="ek-req-empty">{t('student.requirements.none')}</p>
      ) : (
        <>
          {check.skills.length > 0 && (
            <section className="ek-req-card" aria-labelledby="ek-req-skills">
              <h2 id="ek-req-skills">{t('student.requirements.skills.title')}</h2>
              {phone ? (
                <ul className="ek-req-list">
                  {check.skills.map((row) => (
                    <li key={row.skillId}>
                      <div className="ek-req-row-head">
                        <span className="ek-req-name">{row.name}</span>
                        <SkillPill row={row} />
                      </div>
                      <p className="ek-req-muted">
                        {row.yourLevel
                          ? t('student.requirements.skills.needsYou', {
                              level: t(`student.profile.levels.${row.minLevel}`),
                              yourLevel: t(`student.profile.levels.${row.yourLevel}`),
                            })
                          : t('student.requirements.skills.needsNone', {
                              level: t(`student.profile.levels.${row.minLevel}`),
                            })}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <table className="ek-req-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('student.requirements.skills.skill')}</th>
                      <th scope="col">{t('student.requirements.skills.needs')}</th>
                      <th scope="col">{t('student.requirements.skills.yours')}</th>
                      <th scope="col">{t('student.requirements.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.skills.map((row) => (
                      <tr key={row.skillId}>
                        <th scope="row">{row.name}</th>
                        <td>{t(`student.profile.levels.${row.minLevel}`)}</td>
                        <td>
                          {row.yourLevel ? (
                            t(`student.profile.levels.${row.yourLevel}`)
                          ) : (
                            <span className="ek-req-muted">
                              {t('student.requirements.skills.notInProfile')}
                            </span>
                          )}
                        </td>
                        <td>
                          <SkillPill row={row} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}

          {check.roles.length > 0 && (
            <section className="ek-req-card" aria-labelledby="ek-req-roles">
              <h2 id="ek-req-roles">{t('student.requirements.roles.title')}</h2>
              {phone ? (
                <ul className="ek-req-list">
                  {check.roles.map((row) => (
                    <li key={row.roleId}>
                      <div className="ek-req-row-head">
                        <span className="ek-req-name">{row.name}</span>
                        <RolePill row={row} />
                      </div>
                      <p className="ek-req-muted">
                        {t(
                          row.chosen
                            ? 'student.requirements.roles.perTeamCount'
                            : 'student.requirements.roles.perTeamNotAmong',
                          { count: row.membersNeeded },
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <table className="ek-req-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('student.requirements.roles.role')}</th>
                      <th scope="col">{t('student.requirements.roles.perTeam')}</th>
                      <th scope="col">{t('student.requirements.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.roles.map((row) => (
                      <tr key={row.roleId}>
                        <th scope="row">{row.name}</th>
                        <td>{row.membersNeeded}</td>
                        <td>
                          <RolePill row={row} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function SkillPill({ row }: { row: SkillRow }) {
  const { t } = useTranslation();
  return (
    <StatusBadge
      kind={SKILL_KIND[row.status]}
      label={t(`student.requirements.skills.status.${row.status}`)}
    />
  );
}

function RolePill({ row }: { row: RoleRow }) {
  const { t } = useTranslation();
  return (
    <StatusBadge
      kind={row.chosen ? 'positive' : 'neutral'}
      label={t(
        row.chosen ? 'student.requirements.roles.chosen' : 'student.requirements.roles.notChosen',
      )}
    />
  );
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Anchor component={Link} to="/student" size="sm">
      {t('student.profile.back')}
    </Anchor>
  );
}

/** Not on this project's class list, or no such project (404): same as My Team. */
function NotAvailable() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="ek-req">
      <div className="ek-req-unavailable">
        <h1>{t('student.requirements.notAvailable.title')}</h1>
        <p>{t('student.requirements.notAvailable.body')}</p>
        <div>
          <Button onClick={() => void navigate('/student')}>
            {t('student.requirements.notAvailable.back')}
          </Button>
        </div>
      </div>
    </div>
  );
}
