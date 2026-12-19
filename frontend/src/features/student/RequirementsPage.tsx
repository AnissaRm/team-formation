import { Anchor, CloseButton, Skeleton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { client, errorMessage, hasErrorCode, isUnexpected, unwrap, type Schemas } from '../../api';
import { Button, ButtonLink, StatusBadge, type StatusKind } from '../../components';
import { formatDateTime } from '../../i18n/format';
import {
  inputWith,
  requirementsCheck,
  useStudentProject,
  type RequirementChange,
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
 * roles next to the student's one profile, each on its own row. Before the lock a missing or
 * too-low skill, or a role not chosen, can be added there; it saves to the profile (PUT /profile).
 * After the lock the page is read-only (REQ-12) and compares with the live profile (Lina, 9 Dec).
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
        <h1 className="ek-sr-only">{t('common.nav.requirements')}</h1>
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
      <div className="ek-req">
        <BackLink />
        <h1 className="ek-sr-only">{t('common.nav.requirements')}</h1>
        <div className="ek-req-header" role="status" aria-label={t('student.requirements.loading')}>
          <Skeleton height={14} width={90} className="ek-req-eyebrow" />
          <Skeleton height={34} width="60%" />
        </div>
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
  const queryClient = useQueryClient();
  const phone = useMediaQuery('(max-width: 600px)');
  // Next to the 288 px sidebar the tables need more room than a tablet has: short rows up to 1100 px.
  const shortRows = useMediaQuery('(max-width: 68.75em)');
  const [last, setLast] = useState<RequirementChange | null>(null);
  const [showFailure, setShowFailure] = useState(false);
  // The row of the last change. Its button goes away (or is disabled) while it saves, so the
  // focus moves to the row: it reads the new status, and Tab continues from there.
  const row = useRef<HTMLElement | null>(null);
  const focusRow = () => row.current?.focus({ preventScroll: true });

  const save = useMutation({
    mutationFn: (change: RequirementChange) =>
      unwrap(client.PUT('/profile', { body: inputWith(profile, change) })),
    meta: { silent: true },
    onMutate: (change) => {
      setLast(change);
      setShowFailure(false);
    },
    onSuccess: async () => {
      // REL-3: the rows show what the server saved, not what was clicked.
      await queryClient.refetchQueries({ queryKey: profileKey, exact: true });
      void queryClient.invalidateQueries({ queryKey: ['profile', 'snapshots'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      notifications.show({ color: 'green', message: t('student.profile.saved') });
      focusRow();
    },
    onError: (error) => {
      setShowFailure(true);
      focusRow();
      // A 422 means the saved profile is no longer complete: reload it, the banner explains.
      if (hasErrorCode(error, 'VALIDATION_ERROR'))
        void queryClient.refetchQueries({ queryKey: profileKey, exact: true });
    },
  });

  const check = requirementsCheck(project, profile);
  const incomplete = !profile.isComplete;
  const editable = !locked && !incomplete;
  const date = formatDateTime(project.lockAt);
  const empty = check.skills.length === 0 && check.roles.length === 0;
  const actions: ActionProps = {
    editable,
    pending: save.isPending,
    current: save.variables,
    run: (change, button) => {
      row.current = button.closest<HTMLElement>('tr, li');
      save.mutate(change);
    },
  };

  return (
    <div className="ek-req">
      <BackLink />
      <header className="ek-req-header">
        <p className="ek-req-eyebrow">
          {/* G5: the project title keeps its own case; uppercasing turns English titles
              into "ENGİNEERİNG" in Turkish. The course code stays in the eyebrow style. */}
          <Trans
            i18nKey="student.requirements.eyebrow"
            values={{ course: project.courseName, project: project.title }}
            components={{ name: <span className="ek-req-eyebrow-name" /> }}
          />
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
        // A status: it also appears on an open page when the lock date passes.
        <div className="ek-req-notice" data-tone="info" role="status">
          <p>
            {t(phone ? 'student.requirements.lockedShort' : 'student.requirements.locked', {
              date,
            })}
          </p>
        </div>
      )}
      {!locked && incomplete && (
        // D5: an incomplete profile can't be saved from here (PUT /profile checks all of it).
        <div className="ek-req-notice" data-tone="caution" role="status">
          <p>{t('student.requirements.incomplete')}</p>
          <Anchor component={Link} to="/student/profile" size="sm" className="ek-req-link">
            {t('student.requirements.toProfile')}
          </Anchor>
        </div>
      )}
      {showFailure && save.isError && !locked && (
        // Nothing changed; the same change again with Try again (REL-2).
        <div className="ek-req-notice" data-tone="negative" role="alert">
          <div className="ek-req-notice-row">
            <p>
              {isUnexpected(save.error) ? t('errors.INTERNAL_ERROR') : errorMessage(save.error)}
            </p>
            <CloseButton
              size="sm"
              className="ek-req-close"
              aria-label={t('student.requirements.dismiss')}
              onClick={() => {
                setShowFailure(false);
                focusRow();
              }}
            />
          </div>
          {last && !hasErrorCode(save.error, 'VALIDATION_ERROR') && (
            <div>
              <Button kind="secondary" onClick={() => save.mutate(last)}>
                {t('common.status.retry')}
              </Button>
            </div>
          )}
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
              {shortRows ? (
                <ul className="ek-req-list">
                  {check.skills.map((row) => (
                    <li key={row.skillId} tabIndex={-1}>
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
                      <SkillAction row={row} {...actions} />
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
                      {editable && (
                        <th scope="col">
                          <span className="ek-req-hidden">{t('student.requirements.action')}</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {check.skills.map((row) => (
                      <tr key={row.skillId} tabIndex={-1}>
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
                        {editable && (
                          <td className="ek-req-action">
                            <SkillAction row={row} {...actions} />
                          </td>
                        )}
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
              {shortRows ? (
                <ul className="ek-req-list">
                  {check.roles.map((row) => (
                    <li key={row.roleId} tabIndex={-1}>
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
                      <RoleAction row={row} {...actions} />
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
                      {editable && (
                        <th scope="col">
                          <span className="ek-req-hidden">{t('student.requirements.action')}</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {check.roles.map((row) => (
                      <tr key={row.roleId} tabIndex={-1}>
                        <th scope="row">{row.name}</th>
                        <td>{row.membersNeeded}</td>
                        <td>
                          <RolePill row={row} />
                        </td>
                        {editable && (
                          <td className="ek-req-action">
                            <RoleAction row={row} {...actions} />
                          </td>
                        )}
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

interface ActionProps {
  editable: boolean;
  pending: boolean;
  current: RequirementChange | undefined;
  /** `button`: the one pressed; its row gets the focus afterwards. */
  run: (change: RequirementChange, button: HTMLElement) => void;
}

/** "Raise to Advanced" or "Add to my profile"; every action waits while one is saving (REL-2). */
function SkillAction({ row, editable, pending, current, run }: ActionProps & { row: SkillRow }) {
  const { t } = useTranslation();
  if (!editable || row.status === 'covered') return null;
  const level = t(`student.profile.levels.${row.minLevel}`);
  const mine = pending && current?.kind === 'skill' && current.skillId === row.skillId;
  return (
    <Button
      kind="secondary"
      size="compact-sm"
      loading={mine}
      disabled={pending && !mine}
      aria-label={t(
        row.status === 'below'
          ? 'student.requirements.skills.raiseOf'
          : 'student.requirements.skills.addOf',
        { skill: row.name, level },
      )}
      onClick={(event) =>
        run({ kind: 'skill', skillId: row.skillId, level: row.minLevel }, event.currentTarget)
      }
    >
      {row.status === 'below'
        ? t('student.requirements.skills.raise', { level })
        : t('student.requirements.skills.add')}
    </Button>
  );
}

function RoleAction({ row, editable, pending, current, run }: ActionProps & { row: RoleRow }) {
  const { t } = useTranslation();
  if (!editable || row.chosen) return null;
  const mine = pending && current?.kind === 'role' && current.roleId === row.roleId;
  return (
    <Button
      kind="secondary"
      size="compact-sm"
      loading={mine}
      disabled={pending && !mine}
      aria-label={t('student.requirements.roles.addOf', { role: row.name })}
      onClick={(event) => run({ kind: 'role', roleId: row.roleId }, event.currentTarget)}
    >
      {t('student.requirements.roles.add')}
    </Button>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Anchor component={Link} to="/student" size="sm" className="ek-req-link">
      {t('student.profile.back')}
    </Anchor>
  );
}

/** Not on this project's class list, or no such project (404): same as My Team. */
function NotAvailable() {
  const { t } = useTranslation();
  return (
    <div className="ek-req">
      <div className="ek-req-unavailable">
        <h1>{t('student.requirements.notAvailable.title')}</h1>
        <p>{t('student.requirements.notAvailable.body')}</p>
        <div>
          <ButtonLink to="/student">{t('student.requirements.notAvailable.back')}</ButtonLink>
        </div>
      </div>
    </div>
  );
}
