import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from '../test/utils';

const url = (path: string) => `*/api/v1${path}`;
const OPEN = '00000000-0000-4000-8000-000000000901';
const LOCKED = '00000000-0000-4000-8000-000000000902';
const mainNav = () => screen.findByRole('navigation', { name: 'Main navigation' });

describe('AppLayout', () => {
  // A fixed day before seed project 901's lock date (11 Dec, 23:59), so the dates in the sidebar
  // don't change with the calendar.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-09T12:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the navigation of a student, with My profile in the account menu', async () => {
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    const nav = await mainNav();
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/student');
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    // One row per project; only the open project is expanded.
    expect(
      await within(nav).findByRole('link', { name: 'Software Engineering Term Project' }),
    ).toHaveAttribute('href', `/student/projects/${OPEN}/requirements`);
    expect(within(nav).getByRole('link', { name: 'Databases Group Assignment' })).toBeVisible();
    expect(within(nav).queryByRole('link', { name: 'Find teammates' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument();
    // Inbox with its unread count (shell spec, 9 Dec); Account is in the account menu.
    expect(await within(nav).findByRole('link', { name: 'Inbox, 2 unread' })).toHaveAttribute(
      'href',
      '/student/inbox',
    );
    expect(within(nav).queryByRole('link', { name: 'Account' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(await screen.findByRole('menuitem', { name: 'My profile' })).toHaveAttribute(
      'href',
      '/student/profile',
    );
  });

  it('keeps the student Projects label with no projects, so the empty list is reachable (#122 note)', async () => {
    server.use(http.get(url('/projects'), () => HttpResponse.json([])));
    const { router } = renderApp('/student', { role: 'student' });
    const nav = await mainNav();
    await userEvent.click(await within(nav).findByRole('link', { name: 'Projects' }));
    expect(router.state.location.pathname).toBe('/student/projects');
    expect(within(nav).queryByRole('list', { name: 'Projects' })).not.toBeInTheDocument();
  });

  it('links the student Projects label to the Projects list; the rows stay', async () => {
    const { router } = renderApp('/student', { role: 'student' });
    const nav = await mainNav();
    const projects = await within(nav).findByRole('link', { name: 'Projects' });
    expect(projects).not.toHaveAttribute('aria-current');
    await userEvent.click(projects);
    expect(router.state.location.pathname).toBe('/student/projects');
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Projects' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const rows = within(within(nav).getByRole('list', { name: 'Projects' }));
    expect(rows.getAllByRole('link')).toHaveLength(2);
  });

  it('expands the open project: requests badge, dimmed My team and Your links', async () => {
    renderApp(`/student/projects/${OPEN}/teammates`, { role: 'student' });
    const nav = await mainNav();
    const find = await within(nav).findByRole('link', { name: 'Find teammates' });
    expect(find).toHaveAttribute('aria-current', 'page');
    // One request waits for this student's answer (seeded).
    const requests = await within(nav).findByRole('link', { name: 'Requests, 1 waiting' });
    expect(requests).toHaveAttribute('href', `/student/projects/${OPEN}/teammates?tab=requests`);
    const myTeam = within(nav).getByRole('link', { name: 'My team' });
    expect(myTeam).toHaveAttribute('aria-disabled', 'true');
    expect(myTeam).toHaveAccessibleDescription('After the instructor publishes');
    const links = await screen.findByRole('region', { name: 'Your links' });
    expect(links).toHaveTextContent('1 of 2');
    expect(links).toHaveTextContent('0 accepted · 1 pending · 1 free');

    await userEvent.click(requests);
    await waitFor(() => expect(requests).toHaveAttribute('aria-current', 'page'));
    expect(find).not.toHaveAttribute('aria-current');
  });

  it('after the lock: rows stay, no requests badge, links still shown', async () => {
    renderApp(`/student/projects/${LOCKED}/teammates?tab=requests`, { role: 'student' });
    const nav = await mainNav();
    expect(await within(nav).findByRole('link', { name: 'Requests' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Find teammates' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Your links' })).toHaveTextContent(
      '1 accepted',
    );
  });

  it('hides Find teammates, Requests and Your links when requests are off; My team once published', async () => {
    renderApp(`/student`, { role: 'student' });
    db.projects[0]!.findTeammates = 'off';
    db.projects[0]!.teamsPublished = true;
    const nav = await mainNav();
    await userEvent.click(
      await within(nav).findByRole('link', { name: 'Software Engineering Term Project' }),
    );
    // The project row opens its Requirements page (D25).
    expect(await within(nav).findByRole('link', { name: /^Requirements/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const myTeam = await within(nav).findByRole('link', { name: 'My team' });
    expect(myTeam).toHaveAttribute('href', `/student/projects/${OPEN}/team`);
    expect(myTeam).not.toHaveAttribute('aria-disabled');
    expect(within(nav).queryByRole('link', { name: 'Find teammates' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /^Requests/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your links' })).not.toBeInTheDocument();
  });

  it('shows Requirements first, with what the student could still add, before the lock only (D25)', async () => {
    // Project 901 asks for React (Advanced), SQL (Intermediate) and a Front-End Developer; the
    // seeded profile is empty, so all 3 rows are open.
    renderApp(`/student/projects/${OPEN}/requirements`, { role: 'student' });
    const nav = await mainNav();
    const requirements = await within(nav).findByRole('link', {
      name: 'Requirements, 3 you could add',
    });
    expect(requirements).toHaveAttribute('href', `/student/projects/${OPEN}/requirements`);
    expect(requirements).toHaveAttribute('aria-current', 'page');
    const items = within(requirements.closest('ul')!).getAllByRole('link');
    expect(items[0]).toBe(requirements);
    expect(
      await screen.findByRole('heading', {
        name: 'What this project asks for, next to your profile',
      }),
    ).toBeInTheDocument();
  });

  it('drops the Requirements badge when the lock date passes, without a reload (review on #111)', async () => {
    vi.setSystemTime(new Date('2026-12-11T20:58:59Z'));
    renderApp(`/student/projects/${OPEN}/requirements`, { role: 'student' });
    const nav = await mainNav();
    await within(nav).findByRole('link', { name: 'Requirements, 3 you could add' });
    // 901 locks on 11 Dec at 23:59 Istanbul (20:59 UTC) and is still "open" in the mock.
    vi.setSystemTime(new Date('2026-12-11T21:00:00Z'));
    await waitFor(
      () => expect(within(nav).getByRole('link', { name: 'Requirements' })).toBeInTheDocument(),
      { timeout: 3000 },
    );
  });

  it('shows no Requirements badge after the lock', async () => {
    renderApp(`/student/projects/${LOCKED}/requirements`, { role: 'student' });
    const nav = await mainNav();
    expect(await within(nav).findByRole('link', { name: 'Requirements' })).toHaveAttribute(
      'href',
      `/student/projects/${LOCKED}/requirements`,
    );
  });

  it('shows the navigation of an instructor, with the open project and its lock date', async () => {
    renderApp(`/instructor/projects/${OPEN}`, { role: 'instructor' });
    const nav = await mainNav();
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/instructor');
    expect(within(nav).getByRole('link', { name: 'New project' })).toBeInTheDocument();
    expect(await within(nav).findByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Teams' })).toHaveAttribute(
      'href',
      `/instructor/projects/${OPEN}/teams`,
    );
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      `/instructor/projects/${OPEN}/edit`,
    );
    expect(within(nav).getByRole('link', { name: 'Students' })).toHaveAttribute(
      'href',
      `/instructor/projects/${OPEN}/students`,
    );
    expect(within(nav).queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument();
    const lock = await screen.findByRole('region', { name: 'Profile lock' });
    expect(lock).toHaveTextContent('11 Dec, 23:59');
    expect(lock).toHaveTextContent('In 2 days');
    expect(lock).not.toHaveTextContent('Draft hidden from students');
  });

  it('marks Teams with "!" while the draft has warnings, and says the draft is hidden', async () => {
    renderApp(`/instructor/projects/${LOCKED}/teams`, { role: 'instructor' });
    db.projectDetails[LOCKED]!.state = 'drafted';
    server.use(
      http.get(url('/projects/:projectId/publication-check'), () =>
        HttpResponse.json({
          revision: 1,
          blocking: [],
          warnings: [{ kind: 'team_size', teamId: 't1', teamNumber: 1, detail: {} }],
        }),
      ),
      http.get(url('/projects/:projectId/teams'), () =>
        HttpResponse.json({ code: 'NO_DRAFT', message: 'No draft' }, { status: 409 }),
      ),
    );
    const nav = await mainNav();
    expect(
      await within(nav).findByRole('link', { name: 'Teams, Draft has warnings' }),
    ).toHaveAttribute('aria-current', 'page');
    const lock = screen.getByRole('region', { name: 'Profile lock' });
    expect(lock).toHaveTextContent('Passed 04 Dec');
    expect(lock).toHaveTextContent('Draft hidden from students');
  });

  it('opens the drawer with the burger, moves the focus into it and closes it with Escape', async () => {
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    // jsdom applies Mantine's `hiddenFrom="sm"` at any width, so the burger has no accessible
    // name here; find it by its label.
    const burgerNamed = (name: string) => screen.getByLabelText(name, { selector: 'button' });
    const burger = burgerNamed('Open menu');
    expect(burger).toHaveAttribute('aria-expanded', 'false');
    expect(burger).toHaveAttribute('aria-controls', (await mainNav()).id);
    await userEvent.click(burger);
    expect(burger).toHaveAttribute('aria-expanded', 'true');
    expect(within(await mainNav()).getByRole('link', { name: 'Home' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(burgerNamed('Open menu')).toHaveAttribute('aria-expanded', 'false');
    // Focus returning to the burger is checked in the browser: jsdom will not focus an element
    // that the `hiddenFrom` class hides.
  });

  it('switches the language, saves it with PATCH /auth/me and keeps it', async () => {
    let saved: unknown = null;
    server.use(
      http.patch(url('/auth/me'), async ({ request }) => {
        saved = await request.json();
        expect(request.headers.get('X-Requested-With')).toBe('fetch');
        return HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        });
      }),
    );
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });

    await userEvent.click(screen.getByRole('radio', { name: 'TR' }));

    expect(await screen.findByRole('heading', { name: 'Projeleriniz' })).toBeInTheDocument();
    await waitFor(() => expect(saved).toEqual({ language: 'tr' }));
    expect(window.localStorage.getItem('tf.language')).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
  });

  it('uses the language saved on the account after login', async () => {
    server.use(
      http.get(url('/auth/me'), () =>
        HttpResponse.json({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'student@std.medipol.edu.tr',
          fullName: 'Demo Student',
          role: 'student',
          language: 'tr',
        }),
      ),
    );
    renderApp('/student', { role: 'student' });
    expect(await screen.findByRole('heading', { name: 'Projeleriniz' })).toBeInTheDocument();
  });

  it('switches the language before login without calling the server', async () => {
    renderApp('/login', { role: 'none' });
    await screen.findByRole('heading', { name: 'Welcome back' });
    await userEvent.click(screen.getByRole('radio', { name: 'TR' }));
    expect(await screen.findByRole('heading', { name: 'Tekrar hoş geldiniz' })).toBeInTheDocument();
  });

  it('shows the unread count and marks everything as read', async () => {
    renderApp('/student', { role: 'student' });
    const bell = await screen.findByRole('button', { name: '2 unread notifications' });
    await userEvent.click(bell);
    expect(await screen.findByText('You received a teammate request')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('closes the notifications with Escape', async () => {
    renderApp('/student', { role: 'student' });
    await userEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
    expect(await screen.findByText('You received a teammate request')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByText('You received a teammate request')).not.toBeInTheDocument(),
    );
  });

  it('starts with a skip link to the page', async () => {
    renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    await userEvent.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(document.getElementById('main-content')).toHaveAttribute('tabindex', '-1');
  });

  it('links a published-teams notification to My team', async () => {
    const { router } = renderApp('/student', { role: 'student' });
    db.notifications.unshift({
      id: '00000000-0000-4000-8000-000000000899',
      type: 'teams_published',
      projectId: OPEN,
      payload: { projectTitle: 'Software Engineering Term Project' },
      createdAt: '2026-12-01T09:00:00Z',
      readAt: null,
    });
    await userEvent.click(await screen.findByRole('button', { name: '3 unread notifications' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Teams were published' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/student/projects/${OPEN}/team`),
    );
    expect(screen.queryByRole('link', { name: 'Teams were published' })).not.toBeInTheDocument();
  });

  it.each([
    ['student', '/student', ['My profile', 'Account', 'Log out']],
    ['instructor', '/instructor', ['Account', 'Log out']],
  ] as const)('account menu of a %s', async (role, path, items) => {
    const { router } = renderApp(path, { role });
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }));
    const account = await screen.findByRole('menuitem', { name: 'Account' });
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(items);
    await userEvent.click(account);
    expect(router.state.location.pathname).toBe('/account');
    expect(await screen.findByRole('heading', { name: 'Account', level: 1 })).toBeInTheDocument();
  });

  it('logs out, clears the session and returns to /login', async () => {
    const { router } = renderApp('/student', { role: 'student' });
    await screen.findByRole('heading', { name: 'Your projects' });
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(await screen.findByText('Signed in as Demo Student')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });
});
