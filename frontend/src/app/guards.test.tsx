import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { renderApp } from '../test/utils';

const url = (path: string) => `*/api/v1${path}`;

describe('RequireAuth', () => {
  it('sends a logged-out person to /login and remembers the wanted page', async () => {
    const { router } = renderApp('/student/profile', { role: 'none' });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toMatchObject({ from: { pathname: '/student/profile' } });
  });

  it('sends the person to /login when any call later answers NOT_AUTHENTICATED (session ended)', async () => {
    const { router, queryClient } = renderApp('/dev/sample', { role: 'student' });
    expect(await screen.findByText('Python')).toBeInTheDocument();
    // the session ends on the server; the next call fails with 401
    server.use(
      http.get(url('/skills'), () =>
        HttpResponse.json({ error: { code: 'NOT_AUTHENTICATED' } }, { status: 401 }),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: ['skills'] });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('shows an error with a retry button when /auth/me cannot be reached', async () => {
    server.use(http.get(url('/auth/me'), () => HttpResponse.error()));
    renderApp('/student', { role: 'student' });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server');

    server.resetHandlers(); // the connection is back
    await userEvent.click(retry);
    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument();
  });
});

describe('role routing', () => {
  it('sends a student from / to the student home', async () => {
    const { router } = renderApp('/', { role: 'student' });
    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/student');
  });

  it('sends an instructor from / to the dashboard', async () => {
    const { router } = renderApp('/', { role: 'instructor' });
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/instructor');
  });

  it('shows the 403 page when a student opens an instructor route', async () => {
    renderApp('/instructor/projects/new', { role: 'student' });
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
  });

  it('shows the 403 page when an instructor opens a student route', async () => {
    renderApp('/student/projects/abc/team', { role: 'instructor' });
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
  });

  it('renders every route of the route table for the right role', async () => {
    const SEEDED_PROJECT = '00000000-0000-4000-8000-000000000901';
    const student = [
      ['/student', 'Your projects'],
      ['/student/profile', 'Demo Student'],
      ['/student/projects', 'Projects'],
      ['/student/projects/p1/teammates', 'Find teammates'],
      // My Team: p1 is not one of this student's projects, so the page says it isn't available.
      ['/student/projects/p1/team', "This project isn't available"],
      ['/account', 'Account'],
    ];
    for (const [path, title] of student) {
      const { unmount } = renderApp(path, { role: 'student' });
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      unmount();
    }
    const instructor = [
      ['/instructor', 'Projects'],
      ['/instructor/projects/new', 'Create project'],
      // The project page and Edit Project load a real (seeded) project.
      [`/instructor/projects/${SEEDED_PROJECT}/edit`, 'Edit settings'],
      [`/instructor/projects/${SEEDED_PROJECT}`, 'Software Engineering Term Project'],
      [`/instructor/projects/${SEEDED_PROJECT}/teams`, 'Software Engineering Term Project'],
      [`/instructor/projects/${SEEDED_PROJECT}/teams/publish`, 'Approve and publish teams'],
      [`/instructor/projects/${SEEDED_PROJECT}/teams/compare`, 'Compare alternatives'],
      [`/instructor/projects/${SEEDED_PROJECT}/teams/modify`, 'Edit teams'],
      // Team details of a team that doesn't exist: the not-found page (SEC-2).
      [`/instructor/projects/${SEEDED_PROJECT}/teams/t1`, 'Page not found'],
      ['/account', 'Account'],
    ];
    for (const [path, title] of instructor) {
      const { unmount } = renderApp(path, { role: 'instructor' });
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      unmount();
    }
  });

  it('opens the public auth pages without login', async () => {
    const pages = [
      // The real sign-in pages; /verify and /reset-password without a token say the link is not valid.
      ['/register', 'Create your account'],
      ['/verify', "This link has expired or isn't valid."],
      ['/login', 'Welcome back'],
      ['/forgot-password', 'Reset your password'],
      ['/reset-password', 'This reset link has expired.'],
    ];
    for (const [path, title] of pages) {
      const { unmount } = renderApp(path, { role: 'none' });
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      unmount();
    }
  });

  it('shows the 404 page for unknown addresses, logged in or not', async () => {
    const out = renderApp('/nope', { role: 'none' });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    out.unmount();
    renderApp('/student/nope', { role: 'student' });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
