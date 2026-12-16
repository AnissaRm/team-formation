import { VisuallyHidden } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Children, useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import {
  fetchInstructorProject,
  projectKey,
  useInstructorProjects,
} from '../../features/instructor/api';
import { usePublicationCheck } from '../../features/instructor/publish';
import {
  fetchStudentProjects,
  studentProjectsKey,
  type StudentProjectItem,
} from '../../features/student/projectsQuery';
import { requirementsCheck, useStudentProject } from '../../features/student/requirements';
import { fetchMyRequests, myRequestsKey } from '../../features/student/teammateQueries';
import { client, unwrap } from '../../api';
import { useNotifications } from '../../features/notifications/notifications';
import { currentLanguage } from '../../i18n';
import { APP_TIME_ZONE } from '../../i18n/format';
import type { Schemas } from '../../api';
import type { Role } from '../session';

type ProjectState = Schemas['ProjectState'];
import './shell.css';

// The sidebar of every signed-in page (Lina's shell spec, 9 Dec; Figma frames 06, 13, 17, 18, 21,
// 23). Below 768 px the same tree is the drawer (D36). Every state comes from data the pages
// already load: the shell decides nothing about permissions. A menu item shows only once its page
// exists, and badges only on the open project (Anissa, 9 Dec). Turn an item on in the PR that adds
// its page: Inbox and Students are not built yet.

interface Props {
  role: Role;
  /** Called after an item is chosen, so the drawer closes on a phone. */
  onNavigate: () => void;
}

export function SideNav({ role, onNavigate }: Props) {
  return role === 'student' ? (
    <StudentNav onNavigate={onNavigate} />
  ) : (
    <InstructorNav onNavigate={onNavigate} />
  );
}

// --- Items ----------------------------------------------------------------------------------

interface ItemProps {
  to: string;
  label: string;
  current: boolean;
  level?: 0 | 1 | 2;
  /** Visible pill after the label and what a screen reader hears instead; hidden when null. */
  badge?: { text: string; label: string } | null;
  onNavigate: () => void;
}

function Item({ to, label, current, level = 0, badge, onNavigate }: ItemProps) {
  return (
    <li>
      <Link
        to={to}
        className="ek-nav-item"
        data-level={level}
        aria-current={current ? 'page' : undefined}
        onClick={onNavigate}
      >
        <span className="ek-nav-label">{label}</span>
        {badge && (
          <>
            <span className="ek-nav-badge" aria-hidden="true">
              {badge.text}
            </span>
            <VisuallyHidden>, {badge.label}</VisuallyHidden>
          </>
        )}
      </Link>
    </li>
  );
}

/** An item whose page is not open yet: dimmed, still reachable with Tab, with its hint. */
function DisabledItem({ label, hint, level }: { label: string; hint: string; level: 1 | 2 }) {
  const hintId = useId();
  return (
    <li>
      <span
        className="ek-nav-item"
        data-level={level}
        role="link"
        aria-disabled="true"
        aria-describedby={hintId}
        tabIndex={0}
      >
        <span className="ek-nav-label">
          {label}
          <span id={hintId} className="ek-nav-hint" aria-hidden="true">
            {hint}
          </span>
        </span>
      </span>
    </li>
  );
}

function Group({
  label,
  link,
  children,
}: {
  label: string;
  /** Makes the label a link to the group's own page. */
  link?: { to: string; current: boolean; onNavigate: () => void };
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="ek-nav-group">
      <p className="ek-nav-group-label" id={id}>
        {link ? (
          <Link
            to={link.to}
            className="ek-nav-group-link"
            aria-current={link.current ? 'page' : undefined}
            onClick={link.onNavigate}
          >
            {label}
          </Link>
        ) : (
          label
        )}
      </p>
      {Children.count(children) > 0 && (
        <ul className="ek-nav-list" aria-labelledby={id}>
          {children}
        </ul>
      )}
    </div>
  );
}

/** The project in the address, if any: /student/projects/:id/... or /instructor/projects/:id/... */
function openProjectId(pathname: string, role: Role): string | null {
  const match = new RegExp(`^/${role}/projects/([^/]+)`).exec(pathname);
  if (!match || match[1] === 'new') return null;
  return match[1] ?? null;
}

// --- Student --------------------------------------------------------------------------------

function StudentNav({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const projects = useQuery({
    queryKey: studentProjectsKey,
    queryFn: fetchStudentProjects,
    meta: { silent: true }, // Home shows the error; the sidebar just has no rows
  });
  const openId = openProjectId(pathname, 'student');
  const open = projects.data?.find((p) => p.id === openId) ?? null;
  const unread = useNotifications().data?.unreadCount ?? 0; // the bell's list, one request

  return (
    <>
      <div className="ek-nav-tree">
        <Group label={t('common.nav.menu')}>
          <Item
            to="/student"
            label={t('common.nav.home')}
            current={pathname === '/student'}
            onNavigate={onNavigate}
          />
          <Item
            to="/student/inbox"
            label={t('common.nav.inbox')}
            current={pathname === '/student/inbox'}
            badge={
              unread > 0
                ? { text: String(unread), label: t('common.nav.badge.unread', { count: unread }) }
                : null
            }
            onNavigate={onNavigate}
          />
        </Group>
        {/* Shown once loaded, also with no projects, so the Projects page and its empty state
            are reachable (#122 note). */}
        {projects.data && (
          <Group
            label={t('common.nav.projects')}
            link={{
              to: '/student/projects',
              current: pathname === '/student/projects',
              onNavigate,
            }}
          >
            {projects.data.map((project) => (
              <StudentProjectRow
                key={project.id}
                project={project}
                open={project.id === openId}
                pathname={pathname}
                search={search}
                onNavigate={onNavigate}
              />
            ))}
          </Group>
        )}
      </div>
      {open && open.findTeammates !== 'off' && <YourLinks projectId={open.id} />}
    </>
  );
}

/** Where a project row leads: its Requirements page (D25), which every project has. */
function projectHome(project: StudentProjectItem): string {
  return `/student/projects/${project.id}/requirements`;
}

/**
 * The Requirements badge: how many rows the student could still add or raise
 * (requirementsCheck().open), on the open project before the lock only. The same cache entries as
 * the Requirements page, so a change saved there shows here at once.
 */
/** True until the lock date; re-renders when it passes, so the badge goes without a reload. */
function useBeforeLock(lockAt: string): boolean {
  const at = Date.parse(lockAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (Number.isNaN(at) || at <= now) return;
    const wait = Math.min(at - now, 2 ** 31 - 1); // setTimeout's limit; it checks again then
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [at, now]);
  return !Number.isNaN(at) && now < at;
}

function useRequirementsOpen(project: StudentProjectItem, open: boolean): number {
  const beforeLock = useBeforeLock(project.lockAt);
  const enabled = open && project.state === 'open' && beforeLock;
  const detail = useStudentProject(project.id, { enabled });
  const profile = useQuery({
    queryKey: ['profile'],
    queryFn: () => unwrap(client.GET('/profile')),
    enabled,
    meta: { silent: true },
  });
  if (!enabled || !detail.data || !profile.data) return 0;
  return requirementsCheck(detail.data, profile.data).open;
}

function StudentProjectRow({
  project,
  open,
  pathname,
  search,
  onNavigate,
}: {
  project: StudentProjectItem;
  open: boolean;
  pathname: string;
  search: string;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const base = `/student/projects/${project.id}`;
  const requestsOn = project.findTeammates !== 'off';
  const onTeammates = pathname === `${base}/teammates`;
  const requestsTab = new URLSearchParams(search).get('tab') === 'requests';
  // Badges only on the open project; while requests are open, the ones waiting for my answer.
  const requests = useQuery({
    queryKey: myRequestsKey(project.id),
    queryFn: () => fetchMyRequests(project.id),
    enabled: open && project.findTeammates === 'open',
    meta: { silent: true },
  });
  const waiting =
    project.findTeammates === 'open'
      ? (requests.data?.received.filter((r) => r.status === 'pending').length ?? 0)
      : 0;
  const toAdd = useRequirementsOpen(project, open);

  return (
    <>
      <Item
        to={projectHome(project)}
        label={project.title}
        current={false}
        level={1}
        onNavigate={onNavigate}
      />
      {open && (
        <li>
          <ul className="ek-nav-list">
            <Item
              to={`${base}/requirements`}
              label={t('common.nav.requirements')}
              current={pathname === `${base}/requirements`}
              level={2}
              badge={
                toAdd > 0
                  ? { text: String(toAdd), label: t('common.nav.badge.toAdd', { count: toAdd }) }
                  : null
              }
              onNavigate={onNavigate}
            />
            {requestsOn && (
              <Item
                to={`${base}/teammates`}
                label={t('common.nav.findTeammates')}
                current={onTeammates && !requestsTab}
                level={2}
                onNavigate={onNavigate}
              />
            )}
            {requestsOn && (
              <Item
                to={`${base}/teammates?tab=requests`}
                label={t('common.nav.requests')}
                current={onTeammates && requestsTab}
                level={2}
                badge={
                  waiting > 0
                    ? {
                        text: String(waiting),
                        label: t('common.nav.badge.waiting', { count: waiting }),
                      }
                    : null
                }
                onNavigate={onNavigate}
              />
            )}
            {project.teamsPublished ? (
              <Item
                to={`${base}/team`}
                label={t('common.nav.myTeam')}
                current={pathname === `${base}/team`}
                level={2}
                onNavigate={onNavigate}
              />
            ) : (
              <DisabledItem
                label={t('common.nav.myTeam')}
                hint={t('common.nav.myTeamHint')}
                level={2}
              />
            )}
          </ul>
        </li>
      )}
    </>
  );
}

/** "Your links 2 of 3", "1 accepted · 1 pending · 1 free": the student's own counts (REQ-17). */
function YourLinks({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const requests = useQuery({
    queryKey: myRequestsKey(projectId),
    queryFn: () => fetchMyRequests(projectId),
    meta: { silent: true },
  });
  if (!requests.data) return null;
  const { linksUsed, maxLinks, sent, received } = requests.data;
  const accepted = [...sent, ...received].filter((r) => r.status === 'accepted').length;
  const pending = Math.max(linksUsed - accepted, 0);
  return (
    <section className="ek-nav-widget" aria-label={t('common.nav.links.title')}>
      <p className="ek-nav-widget-row">
        <span>{t('common.nav.links.title')}</span>
        {maxLinks !== null && (
          <strong>{t('common.nav.links.used', { used: linksUsed, max: maxLinks })}</strong>
        )}
      </p>
      <p className="ek-nav-widget-muted">
        {maxLinks !== null
          ? t('common.nav.links.counts', {
              accepted,
              pending,
              free: Math.max(maxLinks - linksUsed, 0),
            })
          : t('common.nav.links.countsNoLimit', { accepted, pending })}
      </p>
    </section>
  );
}

// --- Instructor -----------------------------------------------------------------------------

type InstructorProjectItem = NonNullable<ReturnType<typeof useInstructorProjects>['data']>[number];

/** The open project as its pages load it (same cache entry), so a publish shows here at once. */
function useOpenProject(projectId: string | null) {
  return useQuery({
    queryKey: projectKey(projectId ?? ''),
    queryFn: () => fetchInstructorProject(projectId ?? ''),
    enabled: projectId !== null,
    meta: { silent: true },
  });
}

function InstructorNav({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const projects = useInstructorProjects();
  const openId = openProjectId(pathname, 'instructor');
  const isListed = projects.data?.some((p) => p.id === openId) ?? false;
  const open = useOpenProject(isListed ? openId : null).data ?? null;

  return (
    <>
      <div className="ek-nav-tree">
        <Group label={t('common.nav.menu')}>
          <Item
            to="/instructor"
            label={t('common.nav.dashboard')}
            current={pathname === '/instructor'}
            onNavigate={onNavigate}
          />
        </Group>
        <Group
          label={t('common.nav.projects')}
          link={{
            to: '/instructor/projects',
            current: pathname === '/instructor/projects',
            onNavigate,
          }}
        >
          <Item
            to="/instructor/projects/new"
            label={t('common.nav.newProject')}
            current={pathname === '/instructor/projects/new'}
            level={1}
            onNavigate={onNavigate}
          />
          {projects.data?.map((project) => (
            <InstructorProjectRow
              key={project.id}
              project={project}
              state={project.id === openId ? (open?.state ?? null) : null}
              pathname={pathname}
              onNavigate={onNavigate}
            />
          ))}
        </Group>
      </div>
      {open && <ProfileLock project={open} />}
    </>
  );
}

function InstructorProjectRow({
  project,
  state,
  pathname,
  onNavigate,
}: {
  project: InstructorProjectItem;
  /** The open project's state; null for the other rows, which stay closed. */
  state: ProjectState | null;
  pathname: string;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const base = `/instructor/projects/${project.id}`;
  const open = state !== null;
  // "!" while the draft has warnings to review: the server's publication check (REQ-63).
  const check = usePublicationCheck(project.id, state === 'drafted');
  const warnings = state === 'drafted' && (check.data?.warnings.length ?? 0) > 0;

  return (
    <>
      <Item to={base} label={project.title} current={false} level={1} onNavigate={onNavigate} />
      {open && (
        <li>
          <ul className="ek-nav-list">
            <Item
              to={base}
              label={t('common.nav.overview')}
              current={pathname === base}
              level={2}
              onNavigate={onNavigate}
            />
            <Item
              to={`${base}/students`}
              label={t('common.nav.students')}
              current={pathname.startsWith(`${base}/students`)}
              level={2}
              onNavigate={onNavigate}
            />
            <Item
              to={`${base}/teams`}
              label={t('common.nav.teams')}
              current={pathname.startsWith(`${base}/teams`)}
              level={2}
              badge={warnings ? { text: '!', label: t('common.nav.badge.warnings') } : null}
              onNavigate={onNavigate}
            />
            <Item
              to={`${base}/edit`}
              label={t('common.nav.settings')}
              current={pathname === `${base}/edit`}
              level={2}
              onNavigate={onNavigate}
            />
          </ul>
        </li>
      )}
    </>
  );
}

/** "Profile lock", "24 Nov, 23:59", then "In 2 days" / "Passed 02 Nov" and "Draft hidden from students". */
function ProfileLock({ project }: { project: { lockAt: string; state: ProjectState } }) {
  const { t } = useTranslation();
  const lock = new Date(project.lockAt);
  const now = new Date();
  const locale = currentLanguage() === 'tr' ? 'tr-TR' : 'en-GB';
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: APP_TIME_ZONE, ...options }).format(lock);
  const when = `${format({ day: 'numeric', month: 'short' })}, ${format({
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })}`;
  const passed = lock.getTime() <= now.getTime();
  let status: string;
  if (passed) {
    status = t('common.nav.lock.passed', { date: format({ day: '2-digit', month: 'short' }) });
  } else {
    // Whole calendar days in Istanbul, as on the dashboard (lockLine).
    const dayKey = (d: Date) =>
      Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE }).format(d));
    const days = Math.round((dayKey(lock) - dayKey(now)) / 86_400_000);
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
    status = relative.charAt(0).toLocaleUpperCase(locale) + relative.slice(1);
  }
  const draftHidden = passed && project.state !== 'published';

  return (
    <section className="ek-nav-widget" aria-label={t('common.nav.lock.title')}>
      <p className="ek-nav-widget-row">
        <span>{t('common.nav.lock.title')}</span>
        <strong>{when}</strong>
      </p>
      <p className="ek-nav-widget-muted">{status}</p>
      {draftHidden && <p className="ek-nav-widget-muted">{t('common.nav.lock.draftHidden')}</p>}
    </section>
  );
}
